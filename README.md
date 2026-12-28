# Bank Manager

A banking game. `Bank Manager.html` (with the `web/` and `engine/` folders beside it) is the whole game and still runs offline in a browser. The game
server records games to Postgres as a working banking system. The design is in
`Bank Manager Chief Executive mode and banking back end.md`.

## Layout

| Path | What it is |
| --- | --- |
| `engine/engine.js` | The game engine: no DOM, deterministic, double-entry ledger. The single source of truth. |
| `Bank Manager.html`, `web/` | The playable page: a small HTML shell, one stylesheet and the page scripts (`scene.js` the 3D hall, `ui.js` and `screens.js` the screens, `online.js` the optional server link). It loads `engine/engine.js` directly, so there is nothing to build. To play offline, keep the `web/` and `engine/` folders next to the HTML file. |
| `blender/`, `web/models.js` | The 3D hall and its furniture, modelled in Blender by script. `npm run models` builds them and packs them into `web/models.js`. |
| `web/toons.js` | The people: 2D cartoon cut-outs drawn with canvas paths, standing in the 3D hall. |
| `server/` | Fastify game server: accounts, the command API, the replay checker. |
| `db/migrations/` | Postgres schema, applied automatically on server start. |
| `tools/`, `test/` | Headless bots and harness, golden snapshots, server and browser tests. |

## Run it locally

```
docker compose up --build          # Postgres + the game server
```

Open http://localhost:8080. A game started without signing in is still recorded, anonymously: the server makes a guest
player (a random key, no name or email, a one-year cookie). The only notice is about that cookie: a banner on a first visit says "This game
uses a cookie to record your game sessions", with an OK button, and goes for good once it is dismissed or a game starts. There is no other
notice, no consent step after signing in (signing in is all the agreement there is) and no opt-out: nobody can switch recording off, and
the server ignores a request for it. Opening the page records nothing; the
guest is created when a game starts. (Playing the file offline, with no server, records nothing because there is nowhere to send it.) A guest can sign in or create an account to keep their games (registering claims the same player row). A guest
cannot delete their account. No route deletes a game, for anyone. Deleting an account removes the email, password and sessions only: games are kept, tied to nothing but an opaque key. Guests do not get the literacy check, which is for signed-in players.
To sign in to an account, choose "Sign in to save your games", create one, and confirm the address. There is no email
service locally: the confirmation link is written to a table and to the server log.

```
docker compose logs app                                                         # the confirmation link is in here
docker compose exec db psql -U bank -d bank -c "select body from account.outbox order by id desc limit 1"
docker compose exec app node server/replay.js                                   # rebuild every game from its commands and compare
docker compose down -v                                                          # stop and wipe the database
```

**The game menu** (the ☰ button in the top bar, or Escape): opening it pauses the scene. Resume; Save game (the game also saves after every move, and this
sends any moves still waiting for the server); Sound; Account and recording (when a server is there); Save and exit to the title screen, where Continue
picks the game up again; and Sign out for accounts (two taps, and it stops the recording but keeps the game on the device). Guests have no sign out because they have no
password.

## Tests

```
npm test                  # engine: 960 checks, no database needed (golden games, replay, ledger)
docker compose up -d db   # the next two need Postgres
npm run test:server       # API, accounts, ledger, replay, rollback, privacy (throwaway database per run)
npm run test:browser      # the real page in Edge/Chrome against the real server, including going offline
npm run test:all
npm run a11y             # axe-core (WCAG 2.2 A/AA) over every screen at phone and desktop width; needs Edge or Chrome
npm run visual           # screenshots of every screen compared with the approved images in test/visual/baseline/<platform>/
npm run visual:update    # approve what the page looks like now (review the images before committing them)
```


## People

The customers and staff are papercraft cut-outs in the 3D hall (`web/toons.js`): chunky figures with big round heads,
oval eyes, a white die-cut border round every piece and a faint paper grain, which flip like a page when they turn round
or change direction. Each person's look comes from `appearance()` in the
engine (skin, hair colour and style, beard, hat or headscarf, glasses, outfit and colours, skirt, build, height, a stick or a
bag) and is drawn once, with canvas paths, into one small texture: a head for each expression (neutral, smile, frown,
worried, blinking), front, back and side views of the head and body, an arm, a leg, and any long hair, skirt, bag or stick.
The person is a single mesh of a dozen quads that turns to the camera every frame and shows the front, back or side,
mirrored for someone seen from behind or walking left. The game animates the same joints it always has (hips, knees,
shoulders, elbows, head), and the cut-out reads them to swing its legs and arms and turn or nod its head; a soft blob on
the floor is the shadow. The ID photos on documents, in the inbox and on customer cards are drawn from the same parts.

### Reading the hall

The people show what the papers say, so a glance at the hall tells you as much as the text:

- **Body language.** Each customer stands by their manner: a brisk one checks their watch, an anxious one wrings their
  hands and glances at the door, a proud one stands hands on hips, a wary one folds their arms, a flustered one
  rummages. A payment customer shows the cashier's note: on the phone, looking over their shoulder, fidgeting and
  sweating, relaxed, or holding the invoice. Other customers are sometimes on the phone while they queue too, so a
  phone alone proves nothing.
- **Faces.** The ID strip shows the photo on the document beside a close-up of the person at the counter. On an account
  application, "Faces from earlier applications" lists the applicants you decided this game with your decision (kept on
  this device), so a face that comes back can be spotted by eye.
- **Reactions.** Approved customers smile and bounce out; declined ones huff or slump; asked for documents, they rummage
  and a payslip slides over the counter; a caught impostor bolts for the door; someone who runs out of patience storms
  out. After the month's accounts, people you dealt with come back to thank you or to say they are struggling.
- **How the bank is doing.** Queuing customers think about the wait (a face in a thought bubble, happy to cross); a few
  extra customers stand about, more of them and happier when trust is high, grumbling when it is low; an inspector with
  a clipboard walks the floor when the regulator is worried; a board member does the same when the board is losing
  faith. The loan town is a pop-up book: new loans unfold, loans in arrears lean, defaults fold flat. Customers carry
  umbrellas in the rain, wear sunglasses on clear summer days and Christmas jumpers in December.
- **Less reading.** The customer's words sit in a speech bubble beside their head; the trainer's note has the trainer's
  face and marks the fields it talks about; worried advisers speak up in the meeting room, and the name plates show a
  tick, an exclamation mark or a cross as well as a colour. Tap anyone in the hall to see who they are.
- **Comfort.** "Less motion" (or the device's reduced-motion setting) makes flips, bobbing and pop-ups instant. The hall
  has a light papercraft finish (card grain, a vignette and a slight tilt-shift blur), which can be turned off under
  "Text size, theme and volume" and is dropped on slow devices.
- **Without the pictures.** Every photo has a description built from the same appearance data the picture is drawn
  from (skin tone on a neutral scale, hair, beard, glasses, headwear), so an ID photo can be compared with the face at the
  counter by ear. The customer's words and the result of each decision are announced, pop-ups keep keyboard focus
  inside them, and the tap-to-see-who card has no time limit.
- **Phones.** The window view steps back and looks over the counter on a short, wide screen, so the customer and the
  queue's body language stay in view; the customer's words show two lines with a More button.
- **Returning faces.** A face seen at an earlier application comes back a little changed (glasses on or off, or a new
  hairstyle), as a person would, so spotting it stays a judgement.

### Your bank's name and colours

The player names the bank and picks one of seven colour schemes (heritage green, navy and silver, claret and gold,
teal and copper, plum and rose gold, graphite and coral, royal blue and orange) on the title screen, free, as the bank is
founded. Changing them later is a full rebrand, a £3m deal (`REBRAND_COST`): under Bank > Branch, "Plan a rebrand" previews
the new look and shows the capital ratio before and after paying for it. It is locked while paying would take capital
below the regulator's minimum (the engine refuses it too, and says how much more capital it would take), and it asks twice. It is paid in cash, booked as a cost, and makes the local paper. The engine keeps the name and
scheme with the game (`S.brand`, set by `opts.brand` at the start or the `rebrand` command, both checked by
`cleanBrand`), and every letter and headline uses the name. A scheme repaints the hall's
walls, pillars, trim, ropes and marble, the sign over the door, the staff's uniforms, the meeting room and the page's
accent colours; schemes are fixed sets rather than free colours so text keeps its contrast in both themes. Names are
private to the player's own game: the weekly leaderboard stays anonymous.

### A demo video of a release

`tools/demo/make.sh` plays the game on a phone-sized screen and films it into a captioned portrait MP4
(`demo-out/bank-manager-new-release-demo.mp4`). The page runs on a stepped clock with a fixed seed, so the film is smooth
however slowly the machine draws and the same game plays every time; the playthrough is in `tools/demo/film.js`, the
captions in `tools/demo/art.js`.

## 3D models

The hall, the front of the hall, the wealth lounge, the upgrade furniture, the boardroom, the coins, the gilts and the loan
town are modelled in Blender, by Python scripts, so the models are reviewed and changed like any other code. (The people are
2D cartoons; see below.)

| File | What it makes |
| --- | --- |
| `blender/hall.py` | The rooms and furniture, one mesh per material per area, with ambient occlusion baked into a second texture set. Live parts are separate, named nodes: the boards, posters, windows and screens the game draws on, the vault door and wheel, the clock hands. |
| `blender/parts.py` | The coins, gilts and loan-town pieces, as a library of `P_*` nodes. |
| `blender/textures.py`, `blender/lib.py` | Tileable textures (marble floor, plaster, wood, felt, the rug) and the modelling helpers. Everything is modelled in three.js units (metres, Y up) so the numbers match `scene.js`. |
| `tools/models.mjs` | Runs both scripts with Blender as a Python module, compresses the two glTF files (meshopt, quantised) and writes them base64-encoded into `web/models.js`, so the page still runs from a file with no server. |

```
pip install bpy==5.3.1            # Blender 5.3 as a Python module (Python 3.13)
BLENDER_PY=python npm run models  # about 7 minutes on two cores, most of it baking the occlusion; AO_SIZE=1024 for a quick look
npm run models -- --pack          # repack blender/out/*.glb without running Blender
```

The `models` workflow does the same on GitHub whenever `blender/` changes and commits `web/models.js` back to the branch.
The page parses the models a moment after it opens; until then (or if WebGL or WebAssembly is missing) the hall and the
simple shapes that `scene.js` draws for itself stand in, so the game never waits for them. The hall reflects a small
pre-filtered stand-in of itself, so brass and marble pick up soft light. If the first few seconds of drawing are slow, the
scene drops to one pixel per CSS pixel and switches shadows off. `web/gltf-loader.js` and `web/meshopt-decoder.js`
are three.js r128's own loader and decoder, kept beside the page so the models need no extra CDN.

## How a game is recorded

- The page asks the server for a game and plays on its own copy of the engine. The server chooses the seed.
- Each command (decide a case, close the month, buy an upgrade, next year) is sent in order with its sequence number.
  The server checks it, runs it on its own engine and, in one transaction, writes the command, the events, the decision
  with the case's hidden truth, the journal lines and the new state. A repeated or out-of-order command is refused.
- The journal is double entry, stored in whole pence. The database refuses to commit an entry that does not sum to zero.
- `server/replay.js` rebuilds a game from its seed and commands and checks the state, every journal line and the
  decisions against what was stored. It also catches any edit to the stored commands.
- If the connection drops, the page keeps unsent commands in `localStorage` and sends them when it can.
- The loan book is recorded as party, agreement and collateral rows, and each month end as cohorts (product, risk band, month of issue) with balance, rate, probability of default, loss given default, expected loss, risk-weighted assets and arrears buckets. The cohorts are a view computed from the named loans (`portfolio()` in the engine), so they cannot change how a game plays. The replay checks the agreements against the replayed loans. There is no 90+ day bucket: the game writes an account off after two months.
- Every game starts with a **system pricing and credit policy** (`S.policy`, `systemPolicy()` in the engine) that reproduces how the branch game has always priced loans and judged applications. `setPolicy` is refused until the area is unlocked (`progress.unlocked` has `pricing` or `credit`), so until a player gets Chief Executive control they play on the system values. `policyVerdict()` applies the credit policy to an application (approve, refer or decline) using only what the applicant shows. A strong year (rating A or better) hands over the next area, pricing first and then credit, with a letter from the board. The page shows a Policy button once an area is yours. Prices above the system's lose customers and attract riskier ones (mortgages are the most sensitive); `node tools/policy-sweep.js` (`SEEDS=150 YEARS=3` for a stable answer, about 2.5 minutes) checks that no price beats the system price for free. In the last run the system mortgage spread was the best of six. The personal loan and card prices barely moved the result, because the careful bot rarely uses those levers. Taking over credit policy hands the lending desk to the policy (`deskByPolicy()`): mortgage and personal applications are approved or declined by `policyVerdict()`, the bank sees more applications than a branch counter, and only borderline cases reach the player. `node tools/policy-sweep.js --credit` compares cut-offs; in the last run (40 seeds, 3 years) the executive team's cut-offs earned 634, tight 415, loose 274 and "anything goes" lost 757. Named loans are not yet drawn from cohorts, and the desk always offers standard prices. Treasury and capital unlock after the third and fourth strong years. Owning treasury replaces the treasury card with standing rules (`treasuryByPolicy()`: surplus cash above a target share of deposits goes into gilts, long or short as set, and a shortfall is covered by selling gilts at market value). Owning capital replaces the capital card (`capitalByPolicy()`: below the target ratio, raise shares, sell half the new mortgages, or carry on). `node tools/policy-sweep.js --treasury --capital` compares settings. Capital shows a clear optimum: carrying on has the worst tail, raising to a moderate target scores best, and over-capitalising lowers the rating through return on equity. Treasury does not yet bite: gilts are carried at book value in capital, so a long-gilt loss only appears when gilts are sold, so that was true until the next change: a player who owns treasury now carries gilts at market value (`giltCarry()`, `syncGilts()` posts a `gilts.revalue` entry each month and when ownership changes, and handing treasury back returns to cost). Long gilts now win when rates fall and lose heavily when they rise, so the cash target and long share are a real risk-and-return choice. **Quiet months:** taking over an area starts three months with no scheduled liquidity shock, outage or market crash; shocks due in that window move to the month after it (`startQuiet()`, `applyQuiet()`). They start on taking over, not on unlocking, so a player is not penalised for waiting. **Funding** unlocks after treasury and replaces the Bank Rate card with two rules (`fundingByPolicy()`): the savings rate is the market rate plus a gap, and the bank tops up three-month wholesale borrowing to a share of deposits at Bank Rate plus a spread that widens with stress. In a freeze (a liquidity shock month and the two after, or a crash and the month after) nothing is renewed, and a mail warns of the wholesale share and what falls due. Wholesale is a new liability (`wholesale`, `S.wholesale`, `S.wsTranches`) and loans run off at maturity even after funding is handed back. **Dividends** are part of capital policy: a share of each month's profit is paid out (`equity.dividend`), adding up to 8 rating points at a 5% yield, and the regulator objects if capital is below the minimum. Capital is now the last area to unlock. In the sweeps (`--funding`, `--funding-desk`, `--dividends`), a savings gap near zero gave the best rating when the lending desk was running, heavy wholesale (35%) clearly hurt the worst outcomes, and a moderate dividend scored best. **Bonds, large depositors, pool sales.** Funding policy also issues fixed-term bonds (1 to 3 years, fixed rate, repaid or refinanced at maturity, with a maturity-wall warning), accepts offers from large depositors up to a cap (they leave in one decision, far more often in a freeze or when the bank looks weak), and can sell a pool of current mortgages when liquidity is short or as a capital action (action 3). A pool sale keeps 5% as a first-loss slice (`retained`, risk weight 200%) and the buyer pays a discount that widens with market stress and the pool's risk; the bank's loss on a pool never exceeds the slice and the rest falls on investors. New accounts are `bonds` and `retained` (migration 004). In the sweeps (`--bonds`, `--large`, `--pools`): bonds cost money with little visible benefit except in the worst tenth; a small cap on large depositors (15%) was best and bigger caps lost the benefit; a 25% pool of the best loans was nearly as good as raising shares, while selling the worst loans or large pools hurt.

**Financial literacy.** (1) The year-end screen says that default rates are about three times real-world levels and time is compressed. (2) `makeDebrief()` writes three to five notes at each year end, each tagged with its PISA area and the Lusardi and Mitchell question, ranked so that ideas not yet seen come first; the player reads them from the year-end screen or skips them. (3) Games started from the page's New game button have seven recurring households (`S.households`, only when `opts.households` is set, so tutorials, scenarios and the golden games are unchanged): their money moves each month with unemployment and life events, with the loans the player gives them, and with missed payments and overdraft fees; about a third of mortgage, personal and card applications come from them, with a note on what happened last time; a Customers panel shows each household's budget bar, emergency fund and credit score line, and a name on a document opens it. The cast and each closed month are stored in `bank.household` and `bank.household_month` (migration 005). (4) A five-question check (interest, inflation, diversification, mortgage cost, bond prices) is offered before the first recorded game and again after each year played, from the year-end screen. `server/literacy.js` holds the questions and the answer key, so the page never sees it. Results go in `bank.literacy_check` keyed by the opaque player key (migration 006) and are removed when the player is deleted. Views `literacy_progress`, `literacy_by_concept` and `literacy_with_play` exclude any player whose flag was set before the opt-out was removed, and `db/analysis/literacy.sql` has the example queries (a test runs each one).
- Reading a message is not sent: it changes no money. The server accepts a `read` command, but the page skips it.

## Deploying to Azure (Container Apps and Lakebase)

Same pattern as the p-doom human app. Nothing here has been run against Azure or Databricks yet; CI checks the Bicep
syntax and builds the image.

| Thing | Value |
| --- | --- |
| Registry, Container Apps environment, resource group | the playground's existing `builtonplayground`, `managedEnvironment-rgpersonalnustu-b3e2`, `rg-personal-n-ust-ust-built-on-playground`. Nothing new is created but a managed identity, its AcrPull role and the app (`infra/main.bicep`). |
| Database | Databricks Lakebase, project `bank-manager`, database `bank`, created by the `lakebase` workflow. |
| App sign-in to Postgres | a dedicated service principal. The server asks Databricks for a one-hour database credential and renews it after 45 minutes (`server/lakebase.js`; set `LAKEBASE_ENDPOINT`, `PGHOST`, `PGDATABASE` and the `DATABRICKS_*` login). |
| Schema changes | applied by the deploy as the admin service principal (`node server/migrate.js`). The app runs with `MIGRATE=off` and its role can read and write the `account` and `bank` schemas but cannot change them. |

First-time order: run the `lakebase` workflow, then `deploy` with `deploy=true`. The deploy applies the migrations, creates the
app's Postgres role, builds the image in the registry, rolls out the Bicep and runs `scripts/smoke.sh` against the live URL
(register, confirm, sign in, start a game, delete the test player). Secrets: `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`,
`AZURE_SUBSCRIPTION_ID`, `DATABRICKS_HOST`, `DATABRICKS_CLIENT_ID`, `DATABRICKS_CLIENT_SECRET` (admin), and
`BANK_DATABRICKS_CLIENT_ID`, `BANK_DATABRICKS_CLIENT_SECRET` (the app's own service principal, which must be allowed to
request Lakebase credentials for the project; the workflow does not grant that). `ci` runs all the tests on every push.

**Email** goes out through [Resend](https://resend.com) when `RESEND_API_KEY` and `MAIL_FROM` are set (`server/mailer.js`): add the secret
`RESEND_API_KEY` and the repo variable `MAIL_FROM` (an address on a domain verified with Resend, for example `Bank Manager <noreply@yourdomain>`);
the deploy passes them to the app. Without them the app still runs, but confirmation links only land in `account.outbox`, which a real
player cannot use. With Resend on, a real player's link is never stored in the outbox; addresses at `smoke.invalid` stay on the server so the deploy's
smoke test can read its own link. A failed send is logged with the address's domain only and does not fail the request, because sign-up must not
reveal whether an address is registered; the player can use "Forgot password" for another link. Not yet tried against the real service.

## Difficulty

A new career can be played at **Gentle**, **Standard** (the original tuning) or **Hard**, chosen on the title screen. The level is a
`difficulty` option on the `newGame` command, kept with the game (`S.diff`) and in `bank.game.difficulty` (also in `bank.v_game` for the
analysis), so a replay plays the same game. Standard stores nothing and takes the same random draws as before, so old games and the golden
snapshots are unchanged. The training day and the scenarios ignore it, and so does an unknown level.

| | Gentle | Standard | Hard |
|---|---|---|---|
| Credit losses | ×0.8 | ×1 | ×1.3 |
| Chance of a market crash in the year | ×0.4 | ×1 | ×1.6 |
| Funding scares | as designed | as designed | one extra |
| Economic path, soft landing or recovery | 1.7× as likely | as designed | 0.6× |
| Economic path, sticky inflation | 0.6× | as designed | 1.5× |
| Economic path, recession | 0.5× | as designed | 1.8× |
| Board confidence at the start | 70 | 60 | 50 |

The regulator's limits (10.5% capital, 10% liquidity) and the board's removal level (20) are the same at every level. The rating is not
adjusted for level: the year-end screen and the title screen's best rating say which level it was earned at. The values are in `DIFFICULTY`
in the engine, and a test plays 24 seeds at each level to check the order of losses and bad years.

## The year in review and ambitions

**Replay the year.** The year-end screen has a "Replay the year" button. The engine keeps a small log for the current year (`S.yr`: each
month's profit and loss, capital ratio, liquidity and first few events, and each decision with the capital it moved straight away, leaving
out new money from shareholders). `yearReplay()` turns it into the screen: the year in one line, charts of capital ratio and monthly profit,
up to five "moments that mattered" (the biggest decisions and the best and worst months, each with its biggest item), a line on what cost
most, and a month-by-month table. The log starts again each year.

**Ambitions** are long-term goals that run across years, shown on the year-end screen and in a Goals tab in the Bank panel. They are optional
and have no effect on the rating or the game. They are checked once, as each year ends (`S.amb`), and an ambition keeps the year it was met.
The ten are in `AMBITIONS` in the engine: double the deposit base, five good years (BBB or better), three clean years, trust of 80, capital
one and a half times the start, a dividend in three years, a recession year survived at BBB or better, 40 frauds and scams stopped, three
branches, and board confidence of 80. The training day and the scenarios have none. Both are read only, take no random numbers, and are
rebuilt exactly by a replay; the golden checks ignore `yr` and `amb`.

**Ambitions in the database.** As each year ends the server writes one row per ambition to `bank.ambition_result` (migration 014): the
value the player had reached, the target at the time, progress from 0 to 1 (1 once met), and the year it was first met. The target is kept
with the row, so changing a target later never rewrites what a player was set. Analysis reads two views, both limited to games that allow
analysis, are synthetic and are not the training day: `bank.metric_ambition_year` (each game, year and ambition, with the shortfall, the
level of difficulty and that year's rating) and `bank.metric_ambition` (for each ambition and level: games, the share that met it, mean
and median progress, the average shortfall of those who did not, and the average years to meet it). The read-only analysis role can read
both, `db/semantic/bank_metrics.yaml` defines four metrics on them, and queries 10 and 11 in `db/analysis/metrics.sql` answer "how did
players do against each target". `server/replay.js` checks the stored ambitions against the replay.

## Rival banks

Four invented rivals (Northgate Building Society, Hartley & Co, Clearwater Bank, Meridian Direct) appear once the player has **unlocked the
pricing controls**, with a short note from the board. Before that there are none. They are a game option (`opts.rivals`, which the page and
the server turn on for a new career), so a game started without it, and every older game, is exactly as it was.

- **What they do.** Each month the engine moves each rival's saver rate and mortgage price around the market (Bank Rate and its mortgage
  spread) and grows its deposits, and Meridian matches your savings rate when you pay more than it does. Their personalities are set so the
  rivals average out at the market, so being at the market rate costs you nothing on average, but being the best or the worst matters.
  Difficulty scales how far from the market they sit (×0.75 Gentle, ×1.3 Hard).
- **What it does to you.** The deposit flow compares your savings rate with the rivals' average instead of the plain market rate, so paying
  less than they do moves money out and paying more brings it in. If you also set the prices (own pricing), the price at which you start
  losing mortgage and loan customers moves with the rivals' mortgage prices: dearer than they are loses customers, cheaper leaves room to
  charge more.
- **No random numbers.** Their moves are a pure function of the game's seed, the date and your own savings rate, so they never move the random
  stream. `rivalFacts()` is read only. A test plays the same seed twice, and checks that rivals change where savers go, that paying more
  than them draws money in, and that the training day has none.
- **On screen.** A Rivals tab in the Bank panel (once they exist) shows each bank's saver rate, mortgage rate, deposits and share, with your
  own row, and how you compare with the best saver rate and the cheapest mortgage.
- **In the database** (migration 015): `bank.rival` (who, and when introduced), `bank.rival_month` (each rival's saver rate, mortgage rate,
  deposits and share) and `bank.competitor_month` (your side), written as each month closes. Analysis reads `bank.metric_rival_month` (your
  gap to the best saver rate and the cheapest mortgage, share, deposit growth) and `bank.metric_rival` (deposit growth and share in the
  months you led and the months you trailed, by difficulty), which the read-only role can read. `db/semantic/bank_metrics.yaml` has four
  metrics on them and queries 12 and 13 in `db/analysis/metrics.sql` answer "does beating the rivals pay". `server/replay.js` checks the
  stored months and rivals against the replay.

## Screenshot comparison

`npm run visual` (`tools/visual.js`) plays a fixed career (seed 11) and a fixed chief executive game (seed 21), takes a screenshot of each
screen, and compares it with the approved image, the way the golden snapshots catch engine drift. 57 images: every screen at phone (390 wide)
and desktop (1280) width, and the main ones in the light theme, with larger text and at 320px. An image fails if more than 0.05% of its
pixels differ; the actual, expected and difference pictures are written to `shots/visual-diff/` and the command exits 1.

To make the pictures repeatable the page runs with a fixed random number source, animations off, the 3D canvas hidden (its frames depend on
timing and the graphics card) and every request that is not a local file blocked, so web fonts and the 3D library cannot change the result.
That means the text uses the fonts installed on the machine, which differ between systems, so approved images are kept per platform in
`test/visual/baseline/<platform>/` (Windows only so far). On a platform with none, or with no Edge or Chrome, the check is skipped and passes.
The 3D hall itself is not compared; the layout around it is.

**When a change is deliberate**, run `npm run visual:update`, look at the changed images (`git diff --stat test/visual`, or open them) and
commit them with the change. To approve a new platform, run it there once and commit that folder. The check is part of `npm run test:all`.

## Weekly turns and the cast

Two game options, both on for a new career started from the page (the title screen has a **Turns** choice: Weekly or Monthly). A game started
without them, and every older game, plays and replays exactly as before: the golden snapshots are unchanged.

**Weekly turns** (`opts.weeks`, `S.weeks`, `S.wk`). A month runs as four weeks. Week one opens with the month's events and four customers;
each later week (the `nextWeek` command) brings four more, one more with the extra cashier, and some of the month's events (a product idea,
a liquidity scare, an outage, a sanctions hit, the treasurer, an acquisition) wait for the week they were due (`S.wkHold`). The economy, the
accounts and every month-end rule are unchanged, and the month still closes once: `closeMonth` is refused until week four, and the server
refuses it too (`weeks_left`). About 230 decisions a year instead of 85. Most of the extra slots are everyday visits (below), so lending
and the wealth desk grow far less than the number of customers. Over 24 seeds and two years, profit a year against the same games played a
month at a time: careful 156 against 148, greedy 163 against 178, noisy 244 against 255, the wealth bot 285 against 231. The stress test and
the Settings preview step through the weeks on their copy. The training day and the scenarios have no weeks.

**The cast** (`opts.characters`, `S.cast`). People get names from large pools by heritage (British, with Scottish, Welsh and Irish
families; South Asian; West African; Caribbean; Polish and Romanian; Chinese and Vietnamese; Southern European; Turkish, Somali and Middle
Eastern) and by birth decade, so an 85-year-old is a Doreen or a Kenneth and a 19-year-old an Isla or an Alfie. A Polish surname takes its
women's form, and a Sikh woman is a Kaur. No two people the player can meet again share a full name (the last 300 people, every household,
every regular and every borrower). A person still takes exactly four numbers from the random stream, as before; everything else about them
is hashed from those numbers (`castPerson()`, `drawName()`, `makeLook()`).
- **Looks.** Each person has a look: build, height, skin tone, hair style and colour (going grey with age), beard, glasses, a headscarf,
  turban, flat cap, cap or beanie, a skirt, a walking stick or a bag, and clothes from their job: scrubs for a nurse, hi-vis for an
  electrician, a suit for an accountant, a hoodie for a student, a cardigan for a retiree (`appearance()`). The 3D hall and the photo on
  the ID document draw it.
- **Manner.** Calm, chatty, anxious, brisk, proud, cheerful, wary or flustered, shown on the papers under "At the counter", and in how they
  walk and look in the queue. It changes what they do: a proud customer is less likely to take a smaller mortgage offer or sign a personal
  guarantee, a wary one shops around, an anxious one accepts a counter-offer, a brisk or flustered one is less likely to come back with
  documents (`TEMPER_FX`, `fx()`).
- **Motives.** Each customer has a reason for coming in, from their age and what they are asking for ("Has rented for nine years and is
  tired of moving every lease"). They are chosen by hash, never from the hidden truth, so they give nothing away.
- **Regulars** (`S.cast.regs`, at most 60). Anyone the bank has served joins the regulars, with a line on what happened each time. Fraud
  alerts, payments, limit requests, complaints, visits and some loan applications come back from regulars, with their name, face and age
  and a note on when you first served them and what happened last time. An impostor trying to take over a regular's account has their name
  but not their face. The Customers panel lists them beside the households.
- **More variety.** Seven more money-laundering patterns and six more complaints, picked with the same single random draw.

**Everyday visits** (`gen.visit`, `VISITS`): a bereavement (release a small estate or ask for probate), a power of attorney (check with the
Office of the Public Guardian when the signs point to abuse), a couple opening a joint account (speak to the customer alone when one partner
answers every question), a switcher asking you to match a bonus, a request for a gambling block, savings advice (a fixed bond only for money
not needed soon), a student overdraft, a new business, someone about to close everything, and someone locked out of online banking (call
the number on file when the signs point to a takeover). Each has a hidden truth the papers only hint at, and a test checks that under each
truth the best answer is worth more than the others, counting later consequences at their odds. They are most of a weekly game's extra
customers and a few a month with the cast alone.

**On the server.** `POST /api/games` accepts `weeks` and `characters`; the command API accepts `nextWeek`. Migration 016 adds the week to
each decision (`bank.decision.week`) and scores a visit as consistent when the best answer was chosen (`bank.v_decision_truth`).

**Customers in the database** (migration 017), kept apart from the game state:
- `bank.person` holds a name and a look (heritage, presentation, skin tone, hair, headwear, beard, glasses, build, height, skirt, stick,
  bag) and nothing else. It is shared across games: the same name and look is one row wherever it appears, keyed by a hash of the two.
  The same name with another face is another person, so an impostor is not the customer they claim to be.
- `bank.customer` is one row per regular in one game: the person, year of birth, manner, job, when first and last served, how many times,
  whether they hold a mortgage with you and whether they have left. It keeps every regular the game ever had, including those the game has
  since dropped from its list of 60.
- `bank.customer_event` is every time the bank served a regular: the command, year, month and week, the case and the answer, and what
  happened. The game state keeps only the last six; the table keeps all of them.
- `bank.decision.person_id` and `bank.decision.customer_id` say who each decision was about, and `bank.household.person_id` links the
  households to their person.
- The server writes these as each command runs (`syncCustomers()`, `upsertPerson()` in `server/games.js`), including customers served by
  the lending desk at a month end. `server/replay.js` checks the stored customers against the replay: one row per regular the game created,
  and each live regular's person, year of birth, manner, number of times served, events and last outcome.
- Analysis: `bank.metric_customer` (per game: customers, the share served more than once, times served, the share who left, and whether
  the game was weekly) and `bank.metric_customer_manner` (by manner). Both read only games in `v_game`, and the read-only role can read
  them. Queries 14 to 16 in `db/analysis/metrics.sql` use them, including the people who turn up in more than one game.

**Screenshot baselines.** The title screen has a new control, so the approved Windows images for the title change: run
`npm run visual:update` on Windows and review them.

## The tables as a simplified core banking system

Migration 018 persists what used to live only in the game state, so the database can be read as a small core banking
system: products and their prices, the terms in force at any point, a ledger for each loan, and one customer file.

| Function | Where |
| --- | --- |
| Options a game was started with | `bank.game.weekly`, `characters`, `households`, `meetings`, `rivals`, `chief_executive` (older games are filled in from their first command) |
| Products | `bank.product_catalogue`, shared like the chart of accounts: the four loans and four deposit products, the general-ledger account each sits in, and how each is priced |
| Every setting in force | `bank.setting_version`: each pricing, credit, treasury, funding, capital, operations and growth setting, the savings rate, the branch's upgrades and product decisions (overdraft fee, counter, broker, government scheme, cyber cover, wealth desk), and who controls each policy area (locked, system or player). One row per setting per period it held, from the command that set it to the command that replaced it, so any month's terms can be read back. `v_setting_current` is what is in force now |
| Price list | `bank.v_price_list`: each product's rate now, from the current settings and the latest Bank Rate (mortgages by loan-to-value band) |
| A ledger for each loan | Every journal line that moves a loan, its interest or its fees names the loan (`journal_line.subledger`, `subledger_id`). A pool sale is split by loan. `v_loan_statement` is each loan's transactions (drawdown, repayment, interest, fee, write-off, sold); `v_loan_ledger` is each loan's balance from its postings against the agreement's balance; `v_loan_reconciliation` checks the loan book against the general ledger's `loans` account |
| One customer file | A borrower (`bank.party`) links to its person and, unless it is a household, its regular customer; a business loan links to its director. Each customer has a KYC status: verified, verified with documents, or on file (banked here before the player arrived). `v_customer_holding` lists the loans each customer holds |

How it works: the engine lists every setting in force (`settingsFacts()`, pure); the server compares the list before and after each
command and versions what changed (`syncSettings()`). Loan postings carry the loan's number in what reaches the database only, so
the engine's own state, the golden snapshots and every recorded game are unchanged. `server/replay.js` checks the settings in force,
the options, and that nothing has reached the loan book without a loan since lines began to carry one. A game recorded before this
migration still replays: its journal lines are compared by account, and its settings are written in full at its next command.

**Customers' own deposit accounts** (the `accounts` option, with the cast; on for a new career from the page; migration 019).
A customer who opens an account at the counter has one in their name (`S.acc` in the engine, `bank.account` rows `acct-<n>` with
the customer, product, and when opened and closed): a current account, an easy-access saver, a cash ISA, a two-year fixed saver or a
business account. Onboarding, a switch, a student or a new business opens one; savings advice and a bereavement move money the
customer already had in the pool into an account in their name; closing everything closes their accounts and takes their real
balances. Each month a current account sees salary or takings in and spending out, savers have interest credited to the account
(the pool's blended rate now covers only what is left in the pool), and a fixed saver becomes easy access after two years. This
costs the bank a little, because savers in their own accounts earn the full savings rate. Account activity is hashed, so a game with accounts takes the same random numbers as one without.

Every deposit posting now names where it belongs: a customer's account, the retail pool (`deposit` 0) or a large depositor (`large`).
`v_deposit_statement` is each account's statement from the customer's side; `v_deposit_ledger` is each account's balance from its
postings against its recorded balance; `v_deposit_reconciliation` checks the deposits against the general ledger;
`v_customer_holding` now lists deposits beside loans. Journal entries carry a value day (`journal_entry.value_day`,
`v_journal_entry.value_date`): in a weekly game a day in the week it happened, at month end the last day of the month. The replay
checks customers' accounts and that nothing reaches deposits without an account. Journal entries and lines are now written in one
statement each per command.

**Statements that read like a bank's** (migration 020; the interest and correction rules only in games with accounts):
- *Value dates in every game.* A posting's day is how far through the month's customers the counter has got (or the week's, in a
  weekly game), so days run forward through the month; month-end postings take the last day. This is only in what reaches the database.
- *Interest on each day's balance.* Savers earn interest at actual/365 on every day's balance, credited at month end ("Interest: 31
  days at 2.50%"), and paid to the day when an account closes. A new loan's first month of interest runs from the day it was drawn.
- *Corrections, never edits.* A payment paid in at the counter is sometimes returned unpaid by the bank it came from (about one in 25):
  a reversal at month end names the entry it corrects (`journal_entry.corrects`). Refunds of card fraud, scams and upheld complaints
  go into the customer's account, and a refund of a payment made by someone using a customer's identity names that payment. A payment
  made in branch now leaves the customer's account.
- *Narratives.* Every posting to a customer's account says what it was (`journal_entry.narrative`): paid in at the counter, salary in
  and bills out, interest, returned unpaid, refund, account closed.
- `v_deposit_statement` and `v_loan_statement` carry the value date and narrative; `v_correction` lists each correction beside what
  it corrects. The replay checks each entry's value day, narrative and correction.

Realism costs a little: over 24 seeds, careful play earns 140 a year with accounts, against 156 without, mostly because a loan now
earns only part of a month's interest in its first month.

The new views read raw tables, so they are for the owner, not the read-only analysis role.

## Depth: risk, time, faces and a town

One more option, `opts.depth` (`S.depth`), on for a new career started from the page. It has eight parts, each of which can be switched
off on its own (`depth: { clock: false }`); `depth: true` turns them all on. The training day and the scenarios never have it. A game
started without it, and every older game, plays and replays exactly as before: the golden snapshots are unchanged, and so is every game
on the weekly, cast and accounts options.

- **risk: expected credit losses.** Money is set aside for loans that may not be repaid when a loan is made, not when the borrower stops
  paying (IFRS 9 in spirit): a performing loan carries its one-year chance of default times the loss if it defaults, a loan behind
  carries most of the loss (`eclOf()`). At each month end the allowance is trued up to the sum over the book (`provisionMonth()`).
  Defaults follow a loan's age: few in the first three months, most in the second year (`season()`), so a book grown fast looks good
  for a while and then does not. The allowance is a contra-asset (ledger account `provision`), shown at month end, on the year-end
  card and in the Herald. Similar banks are judged with provisions too, so the peer benchmark drops a little.
- **clock: time at the counter.** Each week has 40 minutes at the counter (50 a month at a time, half as much again with the second
  cashier). Every option shows roughly how long it takes; checks, documents and a chatty or flustered customer take longer, a brisk one
  less. When the time runs out, everyone still waiting gives up and leaves, and customer trust falls (`clockSpend()`). A hardship case
  that walks out comes back next month.
- **ids: the photo on the ID.** The face on the ID is not always the face at the counter. Most bad applicants show someone else's ID; a
  genuine customer's photo may be years old (other hair, no glasses); an impostor carries the real customer's ID; and a money mule turned
  away before may come back with a new name and the same face (`idCheck()`, `S.cast.mules`).
- **staff: standing instructions.** In the Branch tab the player can let the team decide card fraud alerts (block on two or more warning
  signs, or on a fraud model score of 70 and over), limit requests (a plan for anyone in persistent debt) and small complaints
  (refund £200 or less). The team decides from what the papers show, and gets about one in twenty wrong. The `setRules` command; the
  rules are settings (`area = 'rules'`); the team's decisions are stored with `decided_by = 'staff'`, so `metric_decision_accuracy` shows
  the player's accuracy and the team's side by side.
- **town: stories that link the regulars.** Each year has one or two arcs: a local employer closes and some regulars lose their jobs
  (they come in for help, their pay falls and their loans get riskier), a courier-fraud ring works through older customers (police warn
  you first), or a new hospital wing brings nurses and paramedics to open accounts. Some regulars work for another regular's business
  and are paid less when it falls behind. A power of attorney case is about one of the bank's own older customers.
- **ramp: a gradual start.** The first month has three kinds of everyday visit; two more arrive each month until all are in play.
- **overdraft: arranged overdrafts** (with accounts). A student, a new business or someone asking for a gambling block can have an
  arranged overdraft on their current account. An over-spender spends into it; interest is charged on what is used (19.9%, 12.5% for a
  business, nothing for a student or under a charges freeze), and a write-off is the overdrawn balance itself. An overdrawn account shows
  as a negative deposit balance.
- **calls: your calls this month.** Each decision is judged against what the bank learned afterwards, by the same rules as
  `v_decision_truth` (`judgeCall()`). Month end shows the month's calls by kind of case, right and wrong, decided by the team or walked
  out, with up to four to look at again (`callsFacts()`). A consequence that arrives months later shows the customer's face and the
  decision that led to it.

**The weekly challenge.** Everyone who plays in the same ISO week plays the same bank: the seed is a hash of the week
(`challengeSeed('2026-W48')`) and the options are fixed (`CHALLENGE_OPTS`: weekly, the cast, accounts, depth, standard level). The title
screen has a **Weekly challenge** button. `GET /api/challenge` gives the week and seed; `POST /api/games { challenge: true }` starts it
(the server picks the week, the seed and the options, whatever else is asked for, and stores `game.challenge`);
`GET /api/challenge/leaderboard` lists the best first-year rating of each player that week, named only as "Banker" and four letters
from a hash of their key. Offline, the page plays the same challenge without a leaderboard.

Migration `021_depth.sql`: the `provision` ledger account; `game.depth` and `game.challenge`; decisions keyed by card as well as
command (one command can now carry the team's decisions and the walk-outs, `decided_by` 'staff' or 'clock'); `v_position` assets net of
the allowance, with `provision_pence`; `v_decision_truth` judges payments in branch and complaints too.

Balance, 24 seeds over two years, with weeks, the cast and accounts: careful play earns 76 a year with depth against 140 without (25 of 48
years rated AAA), the noisy player 27, and the greedy player, who approves every loan, now loses 89 a year where it made 164: provisions
catch a book grown on risky loans before the defaults do. Time ran out in about 40% of weeks, with about one customer in ten weeks
walking out.

## Display, sound and the Settings preview

**Display and sound** (title screen, and the game menu under "Text size, theme and volume"). Three settings kept in the browser on that
device only; none of them reach the game, the save or the server.
- *Text size*: Normal, Large (115%) or Larger (130%). Every font size in the stylesheet and the screens is multiplied by `--ts`, set from
  `data-ts` on the page, so type grows without zooming the layout. Sizes inside the 3D hall's own pictures are not scaled.
- *Theme*: Same as device (follows the device's light or dark setting), Dark or Light. The light theme re-colours the page's chrome (`html[data-theme="light"]`
  in `web/style.css`); the 3D hall, the counter desk and what sits on it keep their dark look, as they are the physical scene.
- *Volume*: a master volume for every sound, on top of the existing on/off.

`tools/a11y.js` audits every screen in dark, light and dark with larger text, at phone and desktop width (132 runs).

**Settings preview.** On the Settings screen, typing a new value shows what the next few months look like before it is saved, in the same
gauges as the Team screen (capital ratio, liquidity, customer trust and, once the board is watching, board confidence), with the change
against the saved settings and the profit over the period. `previewPolicy()` runs the bank forward on two copies of the game, one on the
saved settings and one on the typed ones, using the same random numbers, so the difference is the settings alone. It assumes nothing unusual
happens outside the bank, stops at the end of the year (at most six months), and never touches the real game or its random stream; it is
not a command, so the server never sees it. The stress test remains the way to see how settings cope with a recession.

**Small phones.** Below 400px wide the customer's line above the hall becomes a one-line strip, so it no longer hides the hall on a
320px screen.

## Executive team, early warnings and the stress test

Once a player has been handed any Chief Executive area, the Policy tab opens three screens (Team, Settings, Stress test); none
of this applies to branch-manager play. All of it is in `engine/engine.js` (`indicators()`, `advisers()`, `warnMonth()`,
`stressTest()`, `runStress()`) and uses no random numbers, so it cannot change how a game plays.

- **Early warnings** (`indicators()`): capital buffer, liquidity ratio, survival horizon (days a severe run could be paid out:
  5% of ordinary deposits, every large depositor and any wholesale falling due, against cash and gilts), wholesale share,
  maturity wall over six months, large depositor share, loans behind with payments, riskiest lending, and interest-rate
  sensitivity of a year's net interest income. Each is ok, watch or alarm. At the start of each month the treasurer or
  chief risk officer mails when one gets worse (at most two a month, once per move into a worse band).
- **Executive team** (`advisers()`): finance director, chief risk officer, treasurer and head of operations comment from
  the same numbers and your settings, and some of their advice conflicts (extra yield against the cash that carries you
  through a run). The rules are simple thresholds, not a model.
- **Stress test** (`stress` command): copies the bank, imposes a severe recession counted from the next month (unemployment
  up 4.5 points, house prices down 23%, losses 2.5 times the normal rate, a funding freeze and a market crash) for nine
  months, and lets your standing rules run it. Cards that need a decision take their first allowed option. Overrides let the
  Settings screen test values that have not been saved. The result is stored in `S.stress` and shown on every screen. It
  cannot run on the year-end screen, because there is no month to start from. The copy is isolated: it does not touch the real
  bank, the random stream or the ledger sink (a test checks all three).
- **Starting as Chief Executive:** `POST /api/games` with `chiefExecutive: true` (engine option `opts.chiefExecutive`) starts with
  every area handed over. The page has no button for it yet.

- **Board confidence** (`boardMonth()`, `boardMeeting()`, `resign()`): the board starts to watch once the player has taken over an
  area (being offered one and leaving it alone is safe, so branch play and the golden games are unchanged). Confidence runs
  0 to 100 from 60 and moves every month: up with return on capital ahead of the peer benchmark and a steadily paid
  dividend, down with a lagging return, capital or liquidity breaches, a regulator in enforcement, Bank of England
  borrowing, a big monthly loss, and risk indicators left in alarm, drifting back toward 55 when nothing happens. Every third
  month the board meets and mails where the player stands and why. Below 20 at two meetings in a row, or regulator
  enforcement action at a meeting, ends the job (`over: 'sacked'`, a Herald story, rating D). `resign` ends it voluntarily
  (`over: 'resigned'`), rated on the year so far. In 30 seeds over three years, careful rules were never sacked, greedy
  play was sacked twice, and reckless settings lost the job in 16 and failed the bank in 14. The Team screen shows the
  meter, the next meeting and the last six quarters, and has the resign button.

- **Hedging** (`hedgeByPolicy()`, `swapMonth()`, treasury policy `hedgeTarget` and `hedgeYears`): New mortgages are lent at a fixed rate
  while savers and wholesale lenders follow Bank Rate. A pay-fixed swap pays a fixed rate (Bank Rate plus 0.1 points and a little
  more for a longer term) and receives Bank Rate on a notional amount, so it pays out when rates rise and costs when they
  fall. The standing rule tops swaps up to the target share of the fixed mortgage book each month. Each month's net payment is
  a profit or loss (`pl.swaps`). A swap's value is not in capital, but when it is under water the shortfall is posted as cash
  collateral (`collateral`, an asset that does not count as liquid) and comes back as the value recovers or the swap ends.
  Swaps cannot be cancelled and run to their end even if treasury is handed back. A target above 100% is a bet on rising rates and
  is flagged as an over-hedge. Over three years of careful play, a 100% hedge improved capital in a rate shock by about
  £186k and cost about £106k more in a recession, and 150% cost more again (20 seeds), so it is insurance, not free money.
- **Maturity ladder** (`maturityLadder()`): contractual loan repayments against wholesale and bond funding falling due, in five
  buckets (within a month, 1 to 3, 3 to 6, 6 to 12 months, over a year), with a stressed run on deposits shown separately (5% of
  ordinary deposits and every large depositor in a month). It gives a liquidity coverage figure and a "left after a run" amount
  per bucket, and three more early warnings: funding gap by maturity, swap cover, and collateral posted.
- **Second stress scenario:** the stress test now has a rate shock (Bank Rate to 6.5%, inflation 8%, house prices down 12%) beside the
  severe recession, so a hedge's value shows in one and its cost in the other. Migration 008 adds the `collateral` and
  `pl.swaps` accounts, `bank.hedge`, `bank.hedge_position` and `bank.liquidity_ladder`; the replay checks stored swaps.

- **Bank of England facility** (`boeFacility()`, funding policy `boeTarget`): the central bank lends against the loan book at Bank Rate
  plus 1% after a 30% haircut on the collateral. Owning funding, the player sets how much to keep drawn; the standing rule
  draws up to it (within the collateral) and repays down to it, and the old automatic repayment leaves that amount alone. Using
  it mails from the treasurer, puts a Herald story in the paper, adds an early warning, and costs board confidence for every month
  it is out. Forced emergency borrowing when cash runs out works as before.
- **Funding instruments** (`fundingInstruments()`, `bank.funding_instrument`): wholesale loans and bonds are now identified (id and start
  month, filled in for older saves) and listed with amount, rate and due date on the Team screen; the Bank of England is one running
  facility with no due date. The table keeps one row per instrument, marks repaid ones, and the replay checks the count.
- **Share price** (`shareMonth()`, `bank.share_price`): book value per share times a multiple that starts at 1 and moves slowly: up when
  return on equity beats the 10% cost of equity (damped over the first six months), down with volatile profits, enforcement and
  a capital breach. Shares start at 1,000k. A share issue (the capital card or the standing rule) is priced 10% under the market, creates
  new shares and so dilutes existing holders. The Team screen shows the price, book value, multiple, dividends per share and share
  issues, and the finance director comments (below book value, above book value, and the dilution a raise would cause).
  Tracked only once a Chief Executive area has been handed over.

Migration 009 adds `bank.funding_instrument` and `bank.share_price`.

## Operations (phase 2)

A sixth area, handed over after the other five (`operations` in the unlock order and Policy screen). Until the player takes it over the
executive team runs it well and none of this happens; once taken over, changes to staffing, overtime and projects take effect the
following month. All in `engine/engine.js` (`opsByPolicy()`, `opsMonth()`), using the game's random stream only when the player
owns the area, so branch play and the golden games are unchanged.

- **Teams:** counter, credit referrals, fraud operations, financial crime, complaints and IT change. Each person handles a number of
  cases a month (IT: points of change load). Demand comes from the size of the bank (with scale economies), the economy,
  how many alerts the thresholds raise, arrears and incidents. Work beyond capacity becomes a backlog.
- **What a backlog costs:** counter and credit queues cost customer trust; unprocessed fraud alerts are missed fraud that is refunded;
  unreviewed money-laundering alerts come back as regulator fines three months later; complaints older than eight weeks are upheld
  with redress. Losses are measured against what the executive team's plan misses, so the defaults cost nothing.
- **People:** hiring takes two months to arrive and a third to train, with a one-off cost; letting people go is at once and costs more;
  overtime adds 20% for up to three months, then people burn out; sustained load above 100% makes people leave, and the standing rule
  rehires toward the target. The Team screen shows staff, hires on the way, and the headcount that would run each team at about 80%.
- **Alert thresholds:** one for fraud, one for money laundering. Detection is `1 - (1 - s)^1.5`; false alarms grow with `s` squared, so
  a very sensitive threshold swamps analysts (and blocks genuine customers), and a lax one misses crime.
- **Change programme:** five projects (core banking migration, phased or big-bang; payments; regulatory reporting; mobile app; data
  platform), each with a cost, a duration, an IT load and a benefit. The change meter is running load over IT capacity; above
  100% projects slip and each month risks an outage, a data error or a missed report. A big-bang cutover can fail badly. Stopped
  projects lose the money spent.
- **Suppliers:** card processing, contact centre and IT hosting can be outsourced for lower costs. A supplier can fail, and the regulator
  still holds the bank responsible; oversight spending reduces both the chance and the harm (about £2.5k a month each is the
  sweet spot).
- **Early warnings and advice:** utilisation, oldest case, alerts per analyst, false-alarm rate, alerts closed without review, the change
  meter and supplier incidents, plus Head of operations, finance director and chief risk officer notes.
- **Balance** (two years of careful play, 16 seeds): the plan scores best; a 70% staffing level is slightly worse, 50% much worse (backlogs
  of months, trust and regulator standing falling, some failures); 40% extra staff costs more than it earns; all five projects at once
  fail most banks, and doubling IT staff mostly fixes it; outsourcing without oversight is about break-even on profit with many
  more incidents, and oversight at £8k a supplier costs more than it saves.
- **Data:** migration 010 adds `bank.team_month`, `bank.change_project`, `bank.incident` and `bank.supplier`; the replay checks incidents.

## The monthly executive meeting

In a game started with the meeting option (the page's New game turns it on; tutorials, scenarios and plain engine games do not have it)
settings are not changed on the spot. The player reads the dashboard and the advisers' notes on the Team screen, then tables changes
in Settings. Changes are queued (`S.pq`) and take effect when the month turns, or when the next year begins if it is the year end
(`applyQueuedPolicy()`). A bad value or a locked area is refused when it is tabled, setting a value back to what it already is withdraws the
change, and a handing-back is queued too. The form shows what the settings will become, the queue is listed with a button to
withdraw it, and quiet months and the board's watch start when a takeover takes effect, not when it is tabled. At the start of each
month the executive team mails an "Executive meeting" note (`meetingMail()`): the year's profit, capital and liquidity, what was
decided last month and is now in force, the indicators in trouble, and a line from each of the four advisers. The stress test's
copy still changes settings at once. The server accepts `meetings: true` when a game is created, and the replay is unchanged
because the queue is part of the state.

## Growth (phase 3)

A seventh area, handed over after operations (`growth`). Until the player takes it over none of this happens; once taken over the
random stream is used only for its events, so branch play and the golden games are unchanged. All in `engine/engine.js`
(`growthByPolicy()`, `growthMonth()`, `acquisitionOffer()`). Products and the branch network are modelled as contributions to
profit and to deposits, not as loans and accounts; acquisitions are on the balance sheet, through the ledger.

- **Products** (seven: buy-to-let, business overdrafts and asset finance, ISAs, credit builder card, buy now pay later, packaged accounts,
  green home loans): a launch costs to build, volume grows over a year then settles, and each has its own risk (rates and
  unemployment, sector downturns, the April ISA flight, high early losses, thin margins and big downturn losses, mis-selling, installer
  fraud). One marketing budget is shared across the live products (about £3k each brings in the full volume). Withdrawing a product stops new
  business and its income runs off over a year. The fee level (low, standard, high) earns more and raises the chance of failing the
  regulator's quarterly fair value review, which forces refunds and cuts the price.
- **Incentives and conduct:** the share of bonus tied to sales and to quality, the sales target, a quality gate, retraining spend and a
  one-off clawback. Volume-heavy schemes lift sales within a quarter; sales under pressure may be mis-sold, and the complaints
  are stored up to arrive 12 to 36 months later with redress. Eight upheld complaints in a year bring an independent review at the bank's
  cost (not again within two years). A hidden culture score falls under pressure and recovers with remedies; below 45 whistleblowers
  write to the inbox, and ignoring them makes mis-selling worse. The plan's normal mis-selling is already in the bank's results.
- **Acquisitions:** an offer arrives in the inbox every eight months or so (a car finance lender, a building society's mortgage book, a
  fintech). Light, standard or deep diligence costs £10k, £35k or £90k and tells you progressively more about the hidden loss
  rate, systems and undisclosed commission; then buy or walk away. Paying above book creates goodwill (`goodwill` on the
  ledger), which is deducted from capital in full but is a deal, not a result, so it does not count as a loss. The regulator will not
  allow a bid that would take capital below the minimum. After the purchase 8% of the book leaves, hidden losses arrive over 24
  months, redress surfaces at month six, integration takes a year (and uses change capacity if you run operations; it can slip),
  savings arrive from month 12 if it did not, and an underperforming deal has half its goodwill written down at month 24.
- **Branch network:** seven towns with a population, an age profile and a reliance on cash, set to none, hub or branch. Closing saves running
  costs and loses deposits, local business and trust, most in older cash-reliant towns; closing the last bank in a town makes the Herald and
  costs regulator standing. New towns build deposits and local business over a year.
- **Early warnings:** products still launching, the weakest product's margin, upheld complaints per 1,000 sales, unanswered whistleblower
  reports, goodwill as a share of capital, diligence coverage, integration progress and vulnerable customers hit by closures, plus advisers'
  notes.
- **Balance** (20 seeds, two years of careful play; profit against the plan's 242 in a random economy, 15 in a downturn, 216 in a soft landing and
  345 with sticky inflation): buy-to-let 181, -5, 252, 353; business overdrafts 227, -16, 224, 352; ISAs 178, 11, 178, 305; credit builder 124,
  -144, 149, 223; buy now pay later 55, -207, 184, 207; packaged accounts 184, -32, 206, 248; green loans 118, 31, 155, 263; all seven at
  once fail most banks. No product beats the plan in every economy. Volume-heavy bonuses earn 95, -165 and 95 in a random, downturn and soft
  economy, and a quality gate makes up about half the loss. Closing towns 1 to 3 earns 49, hubs 118, closing the two older towns 159, opening two new
  towns 115 and hubs in them 229 (76 against 15 in a downturn).
- **Data:** migration 011 adds `goodwill` and `equity.writedown` accounts and `bank.product`, `bank.product_review`, `bank.acquisition` (with
  the hidden loss rate the engine knew), `bank.incentive_month` and `bank.branch_site`; the replay checks products and acquisitions.

Every control area in the design is now built.

## The analysis layer

Migration 012 completes the data model and defines the metrics once, as SQL views, in `db/semantic/bank_metrics.yaml` (24 metrics, each
with its view, column, grain and unit; the layout follows the Open Semantic Interchange idea and can be converted to an Apache Ossie model).

- **Tables added:** `market_state` (Bank Rate, unemployment, house prices, share index, inflation, the economy), `policy_setting` (every rule
  change and when it took effect), `account` (the retail pool, each large depositor, each bond, each household's savings), `party_role`
  (borrower and guarantor), `security_holding` (month-end gilts), `risk_month` (rate sensitivity, survival horizon, LCR, wholesale and top-10
  depositor shares, loan to deposit, hedge ratio, collateral, change meter), `year_result` (return on capital and the peer benchmark),
  `alert_month`, `product_month`; `bank.decision` now keeps the papers shown on the desk. `bank."case"` and `bank.document` are views over
  decisions. Every `bank` table carries its FIBO or UOP term in a comment, and a test fails if one does not.
- **Metric views:** `metric_month` (net interest margin, cost/income, cost of risk, capital and liquidity ratios, loan to deposit, arrears
  rates, goodwill share, rate sensitivity, survival horizon, funding concentration, change load), `metric_year` (return on capital against
  peers), `metric_decision_accuracy` (by decision maker and case type: fraud, laundering, sanctions, onboarding, personal and business loans),
  `metric_fraud_month` and `metric_alerts_month` (detection and false alarms), `metric_team_month` (utilisation and oldest case age),
  `metric_product_month` and `metric_conduct_month` (complaints per 1,000 sales). They are built from the ledger (`v_month_pl`, `v_position`)
  and the stored facts, and a test checks them against the game's own figures (net interest, loan to deposit, capital ratio, the parts adding up to profit).
  There is no 90+ day arrears bucket because the game writes an account off after two months.
- **Privacy:** every view reads only games that allow analysis, are synthetic and are not the training day (`v_game`); an `analysis_opt_out` flag set before the opt-out was removed is still
  honoured, and a test confirms such a player appears in none of them. Nothing can set it any more. The `bank_analysis` role can read the metric views, `bank."case"`, `bank.document` and the literacy views, and
  is refused everything underneath. Migration 012 creates it if it may; on Lakebase the deploy can create a login for a service principal
  (secret `ANALYSIS_DATABRICKS_CLIENT_ID`, optional) with `scripts/analysis-role.sql`.
- **Example queries:** `db/analysis/metrics.sql` (nine, including which settings were changed before a bank failed, whether hedging protected the
  margin, and which products pay in which economy); a test runs each, and the metric-only ones as the read-only role.

Still to do: a few hosting pieces (Key Vault, scale to zero, Application Insights, the read replica).

## Things to know

- Game state is stored as `json`, not `jsonb`. Postgres `jsonb` reorders keys and the engine sums floating-point numbers in key order, so a reloaded game could differ by a rounding error from a replayed one.
- The page does not hide a case's hidden truth from the player, since it plays on its own engine. That is fine for a single-player game but would need changing before any competitive mode.
- Not built yet: Key Vault, scale to zero, Application Insights and a read replica for the hosting.
