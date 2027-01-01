# Metrics

This file is the reference for what the app tracks and why. We track usage, not people. The point is UX and UI testing: finding where parties stall, which game modes get played, and whether a change made a flow better or worse. Nothing here is used for ad targeting, and nothing is tied to a person. Personal data never goes in an event name or in event data.

Analytics runs on our self-hosted Umami at `analytics.fullybakedlabs.com`, through the shared `@fullybakedlabs/analytics` package. It replaced GoatCounter in December 2026 (PR #55).

## Current setup

### Page views

Umami's tracker records a page view on load and on every client-side route change. The app never calls `analytics.page()` itself.

Before anything is sent, `window.umamiBeforeSend` (installed in `client/src/index.tsx:13`) rewrites the page URL and the referrer through `cleanUrl` in `client/src/utils/analytics.ts:34-65` (PR #63):

| Real path | Recorded as |
| --- | --- |
| A static page listed in `STATIC_PATHS` (`/`, `/join`, `/how-to-play`, `/submit-cards`, ...) | the same path |
| `/join/<code>` (the lobby) | `/join/:code` |
| `/tv/<code>` (the TV view) | `/tv/:code` |
| `/decks/<id>` (a deck's page) | `/decks/:id` |
| `/decks/<id>/edit` | `/decks/:id/edit` |
| Anything else, including `/<code>` (the game) | `/game/:partyCode` |

Query strings and hashes are dropped from same-site URLs. That matters for deck edit links, which carry the secret edit key after the `#`, and for game links (`/play`), which carry the game's name and rules there. External referrers are left as they are. When you add a static route to `ROUTE_PATH` in `client/src/App.tsx`, add it to `STATIC_PATHS` too, or its views will show up as `/game/:partyCode`.

`tagUmamiScript` (`client/src/utils/analytics.ts:67-73`) also sets `data-exclude-search` and `data-exclude-hash` on the tracker script.

### When tracking is on

- `enabled` is `import.meta.env.PROD` (`client/src/analytics.ts:25`), so `pnpm dev` never loads the tracker.
- An empty `VITE_UMAMI_WEBSITE_ID` turns tracking off. `docker-compose.prod.yml:28-29` supplies the production ID and script URL as defaults.
- `domains` is not set, so the tracker does not filter by hostname. A production build served from localhost (for example a local `docker compose` run with the default ID) will record. Setting `domains: ['<production host>']` in `buildConfig` would close that gap.
- Do Not Track is not honored: the script tag has no `data-do-not-track` attribute.
- If the tracker is blocked or fails to load, `trackEvent` does nothing and never throws.

### Events

All events are sent from the browser through `trackEvent` in `client/src/utils/analytics.ts:77`. The server sends nothing today.

| Event | Fires when | Where | Data |
| --- | --- | --- | --- |
| `party_created` | The server returns a new party code after "Start a party", "Start a party with this deck" or "Start a party with this game" | `client/src/Screens/HomeScreen/HeroSection.tsx`, `client/src/Screens/DeckScreen/DeckScreen.tsx`, `client/src/Screens/PlayScreen/PlayScreen.tsx` | none |
| `deck_created` | The server saves a new deck. Later edits don't count. | `client/src/Screens/DeckEditorScreen/DeckEditorScreen.tsx` | none |
| `party_joined` | The server confirms a seat after the name form is submitted. Counts the host too, and skips rejoins after a reload. | `client/src/Screens/StartGameScreen/StartGameScreen.tsx:133` | none |
| `game_started` | The host's client gets `gameStarted` after the host clicked Start | `client/src/Screens/StartGameScreen/StartGameScreen.tsx:91` | `players` (number of players in the lobby), `deck` (`none`, `mixed` with the base game, or `only` a player-made deck), `rules` (only when the Crazy Eights rules were changed: `changed` in the lobby, or `shared` from a game link) |
| `round_judged` | The judge picks a winning card (Card Czar mode) | `client/src/Screens/PlayerSelectionScreen/PlayerSelectionScreen.tsx:560` | none |
| `round_judged` | The judge locks in a ranking (Serious Business mode) | `client/src/Screens/PlayerSelectionScreen/PlayerSelectionScreen.tsx:824` | none |

Known gaps in the current events:

- `round_judged` fires on the judge's click, before the server confirms.
- God is Dead and Survival of the Fittest have no judge, so their rounds send no event at all.
- Nothing marks the end of a game, and the community card pages send no events.

## Funnels

Each step names the event that measures it. EXISTS means the code sends it today. PROPOSED means it is listed in the next section and not built yet.

### 1. Party setup

Does a party that gets created turn into a game?

| Step | Measured by | Status |
| --- | --- | --- |
| Party created | `party_created` | EXISTS |
| Players seated in the lobby | `party_joined` | EXISTS |
| Game started | `game_started` | EXISTS |
| First round decided | `round_completed` with `round: 1` | PROPOSED |

`party_joined` includes the host, so joins per party is roughly `party_joined / party_created`. The `players` field on `game_started` shows how big started games are. A game needs at least three players, so a low start rate next to a low join rate points at inviting, not at the lobby.

### 2. Invite to seat

Do people who open an invite link actually sit down?

| Step | Measured by | Status |
| --- | --- | --- |
| Lobby opened | page view of `/join/:code` | EXISTS |
| Join failed | `party_join_failed` | PROPOSED |
| Seated | `party_joined` | EXISTS |

Lobby views include the host and every reload, so treat the drop-off as a trend, not an exact rate. `party_join_failed` with its `reason` tells us whether people bounce off a dead code, a full deck or something else.

### 3. Game completion

Do started games get played to the end, and in which mode?

| Step | Measured by | Status |
| --- | --- | --- |
| Game started | `game_started` | EXISTS |
| Rounds played | `round_completed` (all modes) | PROPOSED |
| Game finished | `game_finished` | PROPOSED |

`round_completed` replaces `round_judged` for this funnel because it covers every winner mode and only fires once the server has decided the round. Keep `round_judged` until `round_completed` has a few weeks of data, then decide whether to drop it.

### 4. Community cards

Does the submit page lead to submissions, and does the voting page get used?

| Step | Measured by | Status |
| --- | --- | --- |
| Submit page opened | page view of `/submit-cards` | EXISTS |
| Card submitted | `card_submitted` | PROPOSED |
| Voting page opened | page view of `/community/cards` | EXISTS |
| Vote cast | `card_voted` | PROPOSED |

## Proposed events

Names follow the existing `object_action` style. Data values are short fixed strings or small numbers, never free text.

| Event | Fire from | When | Allowed data | Why |
| --- | --- | --- | --- | --- |
| `round_completed` | Server | A round reaches `VIEWING_WINNER` (winner picked, ranking locked, votes resolved, or the haiku round ends) | `mode` (`czar`, `seriousBusiness`, `godIsDead`, `survivalOfTheFittest`), `round` (1-based number) | Funnels 1 and 3. Covers the modes `round_judged` misses and counts each round once, not once per click. |
| `game_finished` | Server | `getGameWinners()` first returns a result for a game | `mode`, `rounds` (number), `players` (number), `reason` (`score` or `haiku`) | Funnel 3. Shows whether games end and how long they run. |
| `party_join_failed` | Client | The lobby shows a join error or its not-found state | `reason` (`not_found`, `removed`, `deck_empty`, `invalid_name`, `other`) | Funnel 2. Mapped from the server's error, never the error text itself. |
| `card_submitted` | Client | `POST /api/cards/submit` returns success | `type` (`Q` or `A`) | Funnel 4. |
| `card_voted` | Client | `POST /api/cards/:id/vote` returns success | `vote` (`up`, `down` or `duplicate`) | Funnel 4. No card ID. |

Server events need `createServerAnalytics(cfg, { hostname })` wired into the server, with the same website ID. Pass no `url` that contains a party code; use `/game/:partyCode` if a URL is needed at all.

## Never collect

- Party codes, in event data or in URLs. They are short-lived, but anyone holding one can join that game.
- Player display names, including winner names from `getGameWinners()`.
- Card text: submitted cards, played answers, haikus, question cards, the titles and cards of player-made decks, and the names of player-made games.
- Deck ids and edit keys. An id opens the deck, and a key can change or delete it. Parties per deck are counted on the server instead (`decks:plays` in Redis).
- Card IDs or vote targets that would let someone link a vote to a submission.
- Session IDs, socket IDs, IP addresses, or anything from cookies or `localStorage`.
- Anything typed into a form, and raw error messages from the server.
- Moderator or admin activity, keys, or roles.

If a new event seems to need one of these, it doesn't. Use a count, a fixed category or a mode name instead.

## Checking that an event lands

1. Build for production with the website ID set (`pnpm --filter pc_ui build` with `VITE_UMAMI_WEBSITE_ID`, or the production compose build). `pnpm dev` never loads the tracker.
2. Do the action in the browser. In dev tools, look for a request to `analytics.fullybakedlabs.com/api/send` with the event name in the payload, and check that its `url` has no party code.
3. Open the site in the Umami dashboard and go to the Events tab. Events show up within a few seconds. Click an event to see its data fields.

Because `domains` is not set, these test events from a local production build are recorded in the real stats. Until `domains` is configured, test sparingly, or point `VITE_UMAMI_WEBSITE_ID` at a separate test site in Umami.
