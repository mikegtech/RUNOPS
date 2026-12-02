"""Confirm the actual GitHub token claims without logging or sharing the token."""

import base64
import json
import os
from urllib.parse import urlencode
from urllib.request import Request, urlopen


def main():
    audience = "sts.amazonaws.com"
    repository = "mikegtech/RUNOPS"
    subject = (
        f"repo:mikegtech@{os.environ['GITHUB_REPOSITORY_OWNER_ID']}"
        f"/RUNOPS@{os.environ['GITHUB_REPOSITORY_ID']}:environment:showcase"
    )
    query = urlencode({"audience": audience})
    request = Request(
        f"{os.environ['ACTIONS_ID_TOKEN_REQUEST_URL']}&{query}",
        headers={"Authorization": f"Bearer {os.environ['ACTIONS_ID_TOKEN_REQUEST_TOKEN']}"},
    )
    with urlopen(request, timeout=10) as response:
        token = json.load(response)["value"]
    payload = token.split(".")[1]
    claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
    expected = {
        "iss": "https://token.actions.githubusercontent.com",
        "aud": audience,
        "sub": subject,
        "repository": repository,
        "ref": "refs/heads/main",
        "environment": "showcase",
        "workflow_ref": f"{repository}/.github/workflows/deploy-showcase.yml@refs/heads/main",
    }
    mismatches = [claim for claim, value in expected.items() if claims.get(claim) != value]
    if mismatches:
        raise ValueError(f"OIDC claim mismatch: {', '.join(mismatches)}")
    print("Verified the GitHub OIDC repository, subject, environment, workflow, and branch claims.")


if __name__ == "__main__":
    main()
