# RUNOPS V1.0 acceptance

The owner-approved visual and interaction reference is preserved in the repository. Its SHA-256 is `e8e286729eeef02770192d5dc1375e2c15c7d7be955ab820a8b14297e02dd701`. [Frozen prototype and integrity record](../../../docs/design/prototypes/README.md)

## Prototype and implementation

| Approved experience | React implementation | Qualification |
| --- | --- | --- |
| Product shell, 68-pixel activity bar, light and dark themes, mobile navigation, context menus and account avatar | Shared product shell, original palette and SVG artwork, theme and browser-scoped workspace preferences | Matching prototype and product captures at five viewports, keyboard and mobile navigation checks |
| Operations overview | Evergreen assistant hero, metric cards, attention list, fleet chart, execution chart and activity | Desktop and mobile captures in both themes |
| Agents and Applications | Filterable fleet, card and table views, agent details, application tiles and interactive dependency maps | Direct detail refresh, history and narrow layout covered by Playwright |
| Work, Knowledge and Observability | Work board and list, related records, knowledge categories and revisions, signal selection and scoped observations | Playwright verifies each destination, selected detail routes and layout |
| Investigations, Security and Approvals | Evidence dialogs, progression and events, boundary challenge, exact proposal, revision, expiry and decision history | The desktop and mobile journey covers investigation through verified containment and separately authorized reinstatement |
| Assistant | Accessible drawer with context, suggestions, persistent in-session drafts and conversation, expand, minimize and resume. Separate simulated and Quick adapters | Five-width Playwright run covers drawer behavior and focus. Loopback operator tests verify the Quick SDK contract using a stub |
| Settings and Connections | Appearance and account controls, simulation reset, service maturity and evidence classification | All ten named integrations have a scoped capability record or an explicit unavailable state |
| Private operational evidence | Existing owner-bound API and managed broker, read-only fleet and investigation evidence, retained evidence labeled independently | Existing broker tests plus private loopback browser tests |
| Public showcase | Shared React visual system with a separate static TanStack Router entry. Additional views use root hash routes. `/demo/incident` remains a standalone document | Built artifact passed the same-origin browser checks and can use the existing deployment pipeline |

## Run the local checks

Use Node 24.23.0 and pnpm 10.17.1. The deployment qualifier starts a same-origin server with the showcase Content Security Policy. The detailed product journey takes a loopback showcase URL.

```sh
pnpm --dir apps/web install --frozen-lockfile
pnpm --dir apps/web check
pnpm --dir apps/web test
pnpm --dir apps/web build
pnpm --dir apps/web check:showcase
pnpm --dir apps/web test:showcase
pnpm --dir apps/web build:showcase
pnpm --dir apps/web test:showcase:browser http://127.0.0.1:4326 /tmp/runops-v1-evidence
```

To check the private adapter, run `RUNOPS_LOCAL_PREVIEW=1 RUNOPS_QUICK_ALLOWED_ORIGIN=http://localhost:4327 pnpm --dir apps/web dev --port 4327` in a separate terminal. Run `pnpm --dir apps/web test:operator:browser http://localhost:4327`. The browser fixture covers ready, frame-only, fixed agent, late frame failure and session loss. These tests use local fixtures.

## Release differences and gates

The desktop overview and mobile More menu include an incident link for the stable deployment journey. The Connections view uses classified capability records, so its labels differ from the prototype’s fictional connection statuses. The public approval simulator includes an explicit expiration control. The production checkout preserves the reported Supervisor model identifier, `openai.gpt-5.6-luna`.

The anonymous artifact contains browser-owned simulation data. The private workspace shows available scoped evidence and retains uncertainty when a managed result cannot be verified. The provider-owned Quick conversation remains in Quick.

Native Quick OAuth and the complete Quick-to-BMA journey await owner-bound qualification. Omni forwarding and direct trace visibility await authorization and observation. Continuum preview access is pending. Independently authorized AWS operational controls remain gated.

Development evidence stays in the ignored `private-evidence/v1/` directory. The paired overview and assistant screenshots use matching viewport and theme names. Deployment records the released commit, artifact digest and verification outcome in the hosted version metadata. Physical-phone acceptance follows publication of the V1 candidate.

## Related

- [Quick development and verification](quick-development.md)
- [Public showcase deployment](../../../docs/deployment/showcase.md)
