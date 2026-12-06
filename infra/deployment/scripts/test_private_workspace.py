"""Offline policy and routing checks for the prepared private workspace."""

import json
from pathlib import Path
import re
import subprocess
import unittest

import yaml


DEPLOYMENT = Path(__file__).resolve().parents[1]
PRIVATE = DEPLOYMENT / "private-workspace"


class TemplateLoader(yaml.SafeLoader):
    pass


def load_intrinsic(loader, name, node):
    if isinstance(node, yaml.SequenceNode):
        value = loader.construct_sequence(node)
    else:
        value = loader.construct_scalar(node)
    return {name: value}


TemplateLoader.add_multi_constructor("!", load_intrinsic)


def load_template(path):
    return yaml.load(path.read_text(), Loader=TemplateLoader)


def policy(resources, name):
    return resources[name]["Properties"]["PolicyDocument"]["Statement"]


class PrivateWorkspaceTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.showcase = load_template(PRIVATE / "showcase-roles.yml")
        cls.boss = load_template(PRIVATE / "boss-embed-role.yml")
        cls.edge = load_template(DEPLOYMENT / "showcase" / "hosting.yml")

    def test_role_boundaries_and_private_scope(self):
        resources = self.showcase["Resources"]
        for role, boundary in (
            ("PrivateDeployRole", "PrivateDeployBoundary"),
            ("WorkspaceRuntimeRole", "WorkspaceRuntimeBoundary"),
            ("CaseReaderRole", "CaseReaderBoundary"),
        ):
            props = resources[role]["Properties"]
            self.assertEqual(props["PermissionsBoundary"], {"Ref": boundary})
            self.assertEqual(props["ManagedPolicyArns"], [{"Ref": boundary}])
        deployment = policy(resources, "PrivateDeployBoundary")
        self.assertEqual({action for item in deployment for action in self.actions(item)}, {
            "s3:GetObject", "s3:PutObject", "lambda:UpdateFunctionCode", "lambda:PublishVersion",
            "lambda:GetAlias", "lambda:UpdateAlias",
        })
        self.assertEqual(deployment[0]["Condition"], {"StringEquals": {"s3:if-none-match": "*"}})
        self.assertTrue(deployment[-1]["Resource"]["Sub"].endswith(":${WorkspaceReleaseAlias}"))
        runtime = policy(resources, "WorkspaceRuntimeBoundary")
        self.assertEqual(set(runtime[1]["Action"]), {"dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem"})
        self.assertEqual(runtime[1]["Condition"]["Null"], {"dynamodb:LeadingKeys": "false"})
        self.assertEqual(runtime[2]["If"], [
            "CanAssumeBossEmbedRole", {
                "Sid": "AssumeApprovedQuickEmbedRole", "Effect": "Allow", "Action": "sts:AssumeRole",
                "Resource": {"Ref": "BossQuickEmbedRoleArn"},
            }, {"Ref": "AWS::NoValue"},
        ])
        parameters = self.showcase["Parameters"]
        self.assertEqual(parameters["EnableBossEmbedAssumption"]["Default"], "false")
        self.assertEqual(parameters["EnablePrivateReleaseRole"]["Default"], "false")
        for resource in ("PrivateDeployBoundary", "PrivateDeployRole"):
            self.assertEqual(resources[resource]["Condition"], "HasPrivateReleaseRole")
        self.assertEqual(runtime[3]["If"][0], "WorkspaceReadsCase")
        self.assertEqual(self.showcase["Parameters"]["CaseReaderRoleName"]["Default"], "")
        self.assertEqual(resources["CaseReaderRole"]["Condition"], "HasCaseReader")
        reader = policy(resources, "CaseReaderBoundary")
        self.assertEqual(len(reader), 1)
        self.assertEqual(reader[0]["Action"], "dynamodb:GetItem")
        self.assertEqual(reader[0]["Condition"]["ForAllValues:StringEquals"], {
            "dynamodb:LeadingKeys": [{"Ref": "CasePartitionKey"}],
        })

    def test_guided_reader_policies_are_fixed_across_assignments(self):
        resources = self.showcase["Resources"]
        stage = policy(resources, "WorkspaceRuntimeBoundary")[4]["If"]
        self.assertEqual(stage[0], "WorkspaceReadsCase")
        self.assertEqual(stage[1]["Action"], "dynamodb:PutItem")
        self.assertEqual(stage[1]["Condition"]["ForAllValues:StringLike"]["dynamodb:LeadingKeys"], ["showcase-read#*"])
        target = resources["ShowcaseReadTargetPolicy"]
        self.assertEqual(target["Condition"], "HasCaseReader")
        self.assertEqual(target["Properties"]["Roles"], [{"Ref": "CaseReadWorkloadRoleName"}])
        tickets, lease, assume = policy(resources, "ShowcaseReadTargetPolicy")
        self.assertEqual(set(tickets["Action"]), {"dynamodb:GetItem", "dynamodb:DeleteItem"})
        self.assertEqual(tickets["Condition"]["ForAllValues:StringLike"]["dynamodb:LeadingKeys"], ["showcase-read#*"])
        self.assertEqual(lease["Action"], "dynamodb:GetItem")
        self.assertEqual(lease["Condition"]["ForAllValues:StringEquals"]["dynamodb:Attributes"], ["stateKey", "revision", "expiresAt"])
        self.assertEqual(lease["Condition"]["StringEquals"]["dynamodb:Select"], "SPECIFIC_ATTRIBUTES")
        self.assertEqual(assume["Resource"], {"GetAtt": "CaseReaderRole.Arn"})
        runtime = load_template(PRIVATE / "workspace-runtime.yml")
        self.assertEqual(runtime["Parameters"]["GuidedReadEnabled"]["Default"], "0")
        table = load_template(PRIVATE / "showcase-investigations.yml")["Resources"]["Investigations"]["Properties"]
        self.assertEqual(table["KeySchema"], [
            {"AttributeName": "caseKey", "KeyType": "HASH"},
            {"AttributeName": "recordKey", "KeyType": "RANGE"},
        ])

    def test_boss_embed_has_exact_caller_user_and_domain(self):
        resources = self.boss["Resources"]
        role = resources["QuickEmbedRole"]["Properties"]
        self.assertEqual(role["PermissionsBoundary"], {"Ref": "QuickEmbedBoundary"})
        trust = role["AssumeRolePolicyDocument"]["Statement"][0]
        self.assertEqual(trust["Condition"]["ArnEquals"]["aws:PrincipalArn"], {
            "Sub": "arn:${AWS::Partition}:iam::${ShowcaseAccountId}:role/${ShowcaseWorkspaceRuntimeRoleName}",
        })
        [embed] = policy(resources, "QuickEmbedBoundary")
        self.assertEqual(embed["Action"], "quicksight:GenerateEmbedUrlForRegisteredUser")
        self.assertTrue(embed["Resource"]["Sub"].endswith(":user/${QuickUserPath}"))
        self.assertEqual(embed["Condition"], {
            "ForAllValues:StringEquals": {"quicksight:AllowedEmbeddingDomains": ["https://runops.mikegtech.com"]},
            "Null": {"quicksight:AllowedEmbeddingDomains": "false"},
        })
        for parameter in ("QuickUserPath", "ShowcaseWorkspaceRuntimeRoleName"):
            pattern = self.boss["Parameters"][parameter]["AllowedPattern"]
            self.assertIsNone(re.fullmatch(pattern, "*"))

    def test_edge_defaults_and_private_gate(self):
        resources = self.edge["Resources"]
        parameters = self.edge["Parameters"]
        self.assertEqual(parameters["PrivateWorkspaceOrigin"]["Default"], "")
        self.assertEqual(parameters["PublicSandboxAccepted"]["Default"], "false")
        for key, param in parameters.items():
            if "AllowedPattern" in param and "Default" in param:
                items = param["Default"].split(",") if param["Type"] == "CommaDelimitedList" else [param["Default"]]
                for item in items:
                    self.assertRegex(item, "^(?:" + param["AllowedPattern"] + ")$", key)
        edge_inputs = json.loads((PRIVATE / "edge-change-set.example.json").read_text())
        self.assertEqual({row["ParameterKey"] for row in edge_inputs}, set(parameters))
        self.assertEqual(edge_inputs[-1], {"ParameterKey": "PublicSandboxAccepted", "ParameterValue": "false"})
        distribution = resources["Distribution"]["Properties"]["DistributionConfig"]
        _, private_paths, disabled = distribution["CacheBehaviors"]["If"]
        self.assertEqual(disabled, {"Ref": "AWS::NoValue"})
        self.assertEqual([path["PathPattern"] for path in private_paths], ["/workspace", "/workspace/*"])
        self.assertTrue(all(path["TargetOriginId"] == "private-workspace" for path in private_paths))
        self.assertEqual(distribution["DefaultCacheBehavior"]["AllowedMethods"], ["GET", "HEAD"])
        self.assertTrue(all("ResponseCode" not in row for row in distribution["CustomErrorResponses"]["If"][1]))
        self.assertTrue(all(path["CachePolicyId"] == "4135ea2d-6df8-44a3-9df3-4b5a84be39ad" for path in private_paths))
        request_policy = resources["PrivateWorkspaceRequest"]["Properties"]["OriginRequestPolicyConfig"]
        self.assertEqual(request_policy["CookiesConfig"]["Cookies"], {"Ref": "PrivateWorkspaceCookies"})
        self.assertEqual(request_policy["HeadersConfig"], {
            "HeaderBehavior": "whitelist",
            "Headers": ["Origin", "Content-Type"],
        })
        private_headers = resources["PrivateWorkspaceHeaders"]["Properties"]["ResponseHeadersPolicyConfig"]
        self.assertNotIn("CorsConfig", private_headers)
        self.assertNotIn("ContentSecurityPolicy", private_headers["SecurityHeadersConfig"])
        public_headers = resources["Headers"]["Properties"]["ResponseHeadersPolicyConfig"]
        sandbox = public_headers["SecurityHeadersConfig"]["ContentSecurityPolicy"]["ContentSecurityPolicy"]["If"][1]
        self.assertIn("sandbox allow-scripts allow-downloads", sandbox.split("; "))
        self.assertIn("worker-src 'none'", sandbox)
        for name, action in (("PrivateWorkspaceInvokeUrl", "lambda:InvokeFunctionUrl"),
                             ("PrivateWorkspaceInvokeViaUrl", "lambda:InvokeFunction")):
            grant = resources[name]["Properties"]
            self.assertEqual(grant["Action"], action)
            self.assertEqual(grant["Principal"], "cloudfront.amazonaws.com")
            self.assertTrue(grant["SourceArn"]["Sub"].endswith("distribution/${Distribution}"))

    def test_public_missing_asset_status_preserves_origin_boundary(self):
        resources = self.edge["Resources"]
        statements = policy(resources, "SiteBucketPolicy")
        [published] = [item for item in statements if item.get("Sid") == "CloudFrontReadPublishedObjects"]
        [listing] = [item["If"] for item in statements if "If" in item]
        self.assertEqual(listing, ["HasPrivateWorkspace", {
            "Sid": "CloudFrontReturnMissingObjectsAsNotFound",
            "Effect": "Allow",
            "Principal": {"Service": "cloudfront.amazonaws.com"},
            "Action": "s3:ListBucket",
            "Resource": {"GetAtt": "SiteBucket.Arn"},
            "Condition": published["Condition"],
        }, {"Ref": "AWS::NoValue"}])
        self.assertEqual(published["Resource"], {"Sub": "${SiteBucket.Arn}/live/*"})
        distribution = resources["Distribution"]["Properties"]["DistributionConfig"]
        self.assertEqual(distribution["Origins"][0]["OriginPath"], "/live")
        public = distribution["DefaultCacheBehavior"]
        self.assertEqual(public["CachePolicyId"], {"Ref": "Cache"})
        self.assertNotIn("OriginRequestPolicyId", public)
        cache = resources["Cache"]["Properties"]["CachePolicyConfig"]
        forwarded = cache["ParametersInCacheKeyAndForwardedToOrigin"]
        self.assertEqual(forwarded["QueryStringsConfig"], {"QueryStringBehavior": "none"})
        source = resources["RouteRequests"]["Properties"]["FunctionCode"]
        suite = """
const assert = require('node:assert/strict')
function request(uri) {
  return handler({request: {uri, method: 'GET', querystring: {'list-type': {value: '2'}}}})
}
assert.equal(request('/').uri, '/index.html')
assert.equal(request('/demo/incident/').uri, '/demo/incident/index.html')
assert.equal(request('/assets/missing.js').uri, '/assets/missing.js')
for (const uri of ['/assets', '/assets/', '/assets/.', '/assets/..', '/assets/%2e', '/assets/../', '//', '/live', '/releases', '/receipts']) {
  assert.equal(request(uri).statusCode, 404, uri)
}
"""
        subprocess.run(["node", "-"], input=source + suite, text=True, check=True)

    def test_private_viewer_path_guard(self):
        source = self.edge["Resources"]["PrivateWorkspaceRoutes"]["Properties"]["FunctionCode"]
        suite = """
const assert = require('node:assert/strict')
function request(uri, method = 'GET', host = 'runops.mikegtech.com') {
  return handler({request: {uri, method, headers: {host: {value: host}}}})
}
assert.equal(request('/workspace').headers.location.value, '/workspace/')
assert.equal(request('/workspace/auth/callback').uri, '/workspace/auth/callback')
assert.equal(request('/workspace/api/session', 'POST').method, 'POST')
assert.equal(request('/workspace/api/session', 'DELETE').statusCode, 405)
for (const uri of ['/workspace/../private', '/workspace//auth', '/workspace/%2e%2e/api', '/workspace/%2Fapi', '/workspaces/']) {
  assert.equal(request(uri).statusCode, 404, uri)
}
assert.equal(request('/workspace/', 'GET', 'invalid.example').statusCode, 404)
"""
        subprocess.run(["node", "-"], input=source + suite, text=True, check=True)

    @staticmethod
    def actions(statement):
        action = statement["Action"]
        return [action] if isinstance(action, str) else action


if __name__ == "__main__":
    unittest.main()
