# Games for Economics

Free, self-hosted classroom games for teaching introductory microeconomics.

**Market structures** (students run firms, alone or in teams)
- Perfect competition: choose price and quantity; buyers go to the cheapest sellers first.
- Monopolistic competition: price, quantity and branding spend that builds customer loyalty.
- Oligopoly: price competition with differentiated products and random demand shocks; produce to order.
- Monopoly: students see the demand curve and choose price and quantity.

**Games of strategy**
- Repeated prisoner's dilemma (live): anonymous random partners, hidden match length (10–20 rounds by default).
- Prisoner's dilemma strategy tournament: teams describe a strategy in plain English, an AI (Gemini, free tier) turns it into code, teams test it, then a round-robin tournament runs with match-by-match results.
- Public goods: anonymous groups, partners or strangers matching, optional punishment phase.
- Ultimatum and dictator games.
- Tragedy of the commons: groups of three share a fishing lake that regrows from what is left (hidden number of seasons), with an optional anonymous group chat before each decision. A simple extract-or-wait version is a setting.
- Costs and the supply curve: teams get a bakery's (pizzeria's, coffee cart's) bills and a production table, and work through a shared five-step worksheet (sort the bills; marginal product; FC/VC/TC; AVC/AFC/ATC/MC; supply schedule) modelled on the classic cost worksheet. Anyone on a team can edit; teams can check each step. Only the supply schedule is scored: at each price, how close the team's profit is to the best possible. The instructor ends the game; an answer key and the class's average supply curve are shown at the end.
  - Sorting the bills takes two answers per bill: "Do you pay it if you close today?" (yes / no / already paid) and, for bills you pay, fixed or variable. The game then builds a list of the fixed and variable costs that students can copy straight into Excel.
  - **Assignment / practice mode** (Pace: "Any time"): the game opens as soon as it is created, with no Start button. Students join whenever they like and work on their own, then press Submit to be scored. The instructor chooses one attempt, a set number, or unlimited attempts (best score counts). Closing the game scores any saved but unsubmitted work.
  - **Homework:** an assignment can have a due date (set when you create it, changeable or removable on its control page). At the due time it closes itself and is scored, exactly like "Close it now". Students see the due date on their class page and in the game. The control page's "Copy student link" button copies a link to the game for your course site or an email; a student who opens it before joining your class is asked for the class code and then goes straight to the game. The link survives Google sign-in.
  - **Easy version:** only rent, insurance, workers, ingredients and packaging (no opening costs, no income given up, no per-batch energy, no card fee).
  - **Solve it on screen:** the instructor's control page has a "Solve it on screen" page with the same worksheet, for working the problem in front of the class before or after the game. It can fill in each step's answers or clear them.
- Managing classes: the class page lists every game with a Delete button (each game's control page also has one at the bottom), has "Download all grades (one file)" (one row per student, one column per started game; blank = never joined), and a "Delete this class" section that asks you to type the class name. Archiving still hides a class without deleting it.
- Excel-friendly tables: every cost table (in this game and in the market games) has a "Copy table" button that copies clean numbers (no $ or commas) ready to paste into Excel or Google Sheets. Pasting a block of cells from Excel into a worksheet fills its inputs down and across.

## Assignment mode (online, any time before a due date)

Every game can run as an **assignment** instead of live in class: the four market games, the costs game, the strategy tournament, and the strategy games (repeated prisoner's dilemma, public goods, commons, ultimatum/dictator). Choose it under "How it runs" when you create the game. Live play is unchanged and stays the default.

An assignment opens as soon as you create it. Each student works alone, at their own pace, with no timer, and can leave and come back on any device.

| Setting | Choices | Default |
|---|---|---|
| How it runs | Live in class, or assignment | Live |
| Due date | Any time, or none | On, one week ahead, 11:59 PM (assignments); off (live tournaments) |
| Attempts | One, a set number, or unlimited; the best score counts | A set number: 3 (costs game: unlimited) |
| Rounds (the four market games) | 3 to 30 scored rounds | 8 |
| Different scenarios (strategy games: different sets of partners) | 1 to 50; 1 = the same for everyone | 20 |
| Costs differ between scenarios by up to | 0 to 50% | 20% |
| Practice round first, not scored | On or off; it comes before the first attempt only | On |
| Grade by | Performance or completion | Performance (tournament: completion). Strategy games are always graded by completion |
| Demand changes between rounds (monopoly) | Intercept and slope, up to ± a percentage | ±25% and ±20% |
| Buyers and price sensitivity change between rounds (oligopoly, monopolistic competition) | Up to ± a percentage each | ±25% and ±25% |
| Brand effect on appeal and on price sensitivity (monopolistic competition) | Any | 0.3 and 0.2 (live games: 0.6 and 0.5) |
| Questions after the game | One to three, with an optional minimum number of words | Off (strategy games: on, with two suggested questions) |
| Computer partners (prisoner's dilemma) | 1 to 10, one match with each | 5, with 6 to 12 rounds each (live games: 3 matches of 10 to 20) |
| Rounds without and with punishment (public goods) | 0 to 20 each | 6 and 6 (live games: 10 and 10) |
| Fishing games and seasons (commons) | 1 to 5 games, up to 20 seasons | 2 games of 6 to 10 seasons |
| Bonus points for first place (tournament) | 0 to 100, in its own column | 0 |
| 8 computer strategies (tournament) | On or off | On for assignments |

**How scores work (0 to 100)**
- *Monopoly:* total profit in the scored rounds ÷ the best possible total × 100. The best possible is found by checking every whole-number quantity at the highest price that sells it, and sitting out. Settings whose best total is not above zero are refused.
- *Perfect competition:* the average of the round scores. A round scores 100 for the best possible profit and 0 for the profit from sitting out. Every attempt has at least one price so low that sitting out is best; there, sitting out scores 100, and producing loses points by the extra loss as a share of the avoidable fixed cost.
- *Oligopoly:* the average of the round scores. A round scores 100 for the best profit available against what the rivals did that round, and 0 for the profit from sitting out.
- *Monopolistic competition:* branding pays off in later rounds, so the whole game is compared with a reference plan, played against the same rivals: spend the same on branding each round, stop some rounds before the end, and set the price and output that would be best if rivals kept last round's prices. The best such plan scores 100 and sitting out all game scores 0. Scores are capped at 100.
- *Completion:* the share of scored rounds played (tournament: 100 for a submitted strategy that runs).
- *Strategy games:* finishing earns 100, whatever the student earned in the game, because that depends partly on the partners they got. Stopping early earns the share of the game that was played. In the ultimatum and dictator games, submitting an answer earns 100. Points for the written answers are yours to give, in their own column.
- Rounds not played earn 0. A student with no finished attempt at the due time gets the unfinished one as it stands, marked "incomplete".
- In grade files, blank means never started and 0 means started but earned nothing.

**Scenarios.** Each assignment has a set of scenarios (20 by default, 1 to 50). A scenario has its own wage, raw material price and fixed cost (within ±20% of your numbers by default) and its own demand curves or market prices, so the best answers differ. Each student goes through the set in an order of their own, one scenario per attempt, and meets no scenario twice before seeing them all. Two classmates will sometimes have the same one. After each attempt students see the best answers with the reasons, and can try again with new numbers. Set the number of scenarios to 1 to give everyone the same numbers. The set comes from the assignment's secret seed, so nothing needs to be prepared by hand.

**Tables, not formulas.** Each round opens with a table to decide from: what each quantity or price would bring in and cost. The equation behind it is a footnote. In hard mode the table leaves out costs. The classroom monopoly game shows the same kind of table, for the whole game because its demand does not change; students can fold it away.

**Computer rivals.** Oligopoly has 5 and monopolistic competition has 9, always labeled as computer players. They are the same ones as in the demos, share the student's costs, and choose at the same time as the student. Students see last round's prices (and brand strength), never what a rival will do next. The number of buyers and how much they care about price change every round, so one good price cannot simply be repeated. Simulated students score, on average: table readers 95 to 98, "match the rivals" 91 in oligopoly and 53 in monopolistic competition, careless ones 10 to 40.

**Strategy games with computer partners.** Students are always told that their partners are computer players. What the partners will do, how they are programmed and how long a match lasts never leave the server during an attempt; the look back afterwards shows all of it.
- *Repeated prisoner's dilemma:* one match with each partner. Everybody meets one that copies them (Tit for Tat) and one that always defects; the others are drawn from Tit for Two Tats, Grim Trigger, Win-Stay Lose-Shift, always cooperate and random. Afterwards students see each partner's rule, and what always cooperating, always defecting or copying would have earned with the same partners.
- *Public goods:* a group with a free rider and followers, one of whom punishes low contributors. Part 1 has no deductions and Part 2 has them; the look back compares the two. In simulations, giving nothing earns more than giving everything in Part 1 (24 against 17 tokens a round), and less in Part 2 (21 against 26).
- *Tragedy of the commons:* careful, greedy and copycat fishers, or the simple extract-or-wait version. There is no chat in assignments, because scripted replies could confuse students.

**Ultimatum and dictator assignments** have no computer players. Each student submits one offer and (ultimatum) the smallest offer they would accept, and can change both until the due date. When the assignment closes, everyone is matched at random in a circle, so each student makes one offer and receives one, whatever the class size. Students see their two results without names, and what the class chose when 5 or more took part; you see who was matched with whom. A student with an extension is matched when their time is up, and nobody else's result changes.

**After an attempt.** Students see each choice beside the best one, with the reason. Oligopoly also shows the Nash price and the price that would earn all firms the most; monopolistic competition shows the reference plan. The class average appears once the class due date has passed and the student is done, and only if at least 5 students finished. The instructor sees it any time.

**Questions after the game.** Turn on "Ask questions after the game" to add one to three questions; suggested ones are filled in and can be changed. Students answer after finishing the game once. Drafts save as they type, and submitted answers can be replaced until the due date. The game's page lists all answers with a box for points. Answers and points are in the grade download, points have their own column in the class gradebook, and neither ever changes the score.

**Extensions.** On the game's page, "Manage" next to a student gives them a later due date, extra attempts, or both. Closing the assignment for the class leaves that student open. If everything has already closed, it opens again for that student only. "Close it for everyone" also ends the extensions. An assignment is fully closed (and the costs answer key appears) only when the last extension is over.

**Instructor tools.** The game's page lists every student (not started, in progress with the round, submitted, incomplete) with score, profit, attempts, last activity and extension. You can open a student's rounds, reset an attempt (the old one stays on record with who reset it and when), copy the emails of students who haven't finished, preview the assignment as a student, and download grades, all rounds, or a file with only name, ID, email and score for your course site.

**Strategy tournament.** Submissions close at the due date, but the tournament waits for you: the class page and the game page show "Submissions closed: ready to run". Students can join for as long as strategies are being written. If the AI translator is unavailable, students keep their text and can choose and adjust a ready-made strategy.

**How it stays fair.** The browser sends only decisions; the `assignment` edge function plays the round with the same engine as live games and saves it. A round can be played only once, whatever is clicked twice or open in another tab. The random seed is saved, so an attempt can be replayed if a grade is questioned; it is never sent to a browser, and neither are the best answers of an attempt that is still being played.

Every game also has a **demo mode** (`#/demo`, no sign-in needed): play alone against simulated players, with no timer and nothing saved. Assignment demos: `#/demo/<game>/assignment`, for example `#/demo/monopoly/assignment` or `#/demo/pd_live/assignment`.

Every game has a comprehension check, a round timer controlled from the instructor screen, a projector view, leaderboards (configurable), and CSV exports with student names, emails and IDs for grading.

## Accessibility

The target is WCAG 2.2 AA. Assignments have no timers; questions like "Are you sure?" wait as long as needed; errors stay next to the field until fixed. Every chart has a short summary and a "Show as table" button, and its lines differ in marker and dash as well as color. Each page has its own title and a skip link, focus moves to the main heading when the page or round changes, and one short status message announces each result. "Simple view" (top right) gives a plain page; the choice is remembered on that device. When you add a color, keep text at 4.5:1 against the finished background, gradients included.

## How it is hosted (all free tiers)

| Part | Where |
|---|---|
| Web pages | GitHub Pages (`site/` folder) |
| Sign-in (Google), database, live updates | Supabase |
| Game engine (ends rounds, computes results) | Supabase Edge Function `engine`, triggered every 5 seconds by `pg_cron` |
| Assignment rounds (one student at a time) | Supabase Edge Function `assignment`, called by the student's browser; JWT verification on |
| Strategy translator | Supabase Edge Function `translate-strategy` calling Gemini |
| Keep-alive | GitHub Action pings the database every 3 days so the free project never pauses |

Rounds advance on the server, so a game keeps running if the instructor's laptop closes.

## One-time setup

1. **Google sign-in**: create an OAuth client in Google Cloud Console (type "Web application"), add the redirect URI `https://sbhalwcucckiposfrdjv.supabase.co/auth/v1/callback`, then paste the client ID and secret into Supabase → Authentication → Sign In / Providers → Google.
2. **Allowed site address**: Supabase → Authentication → URL Configuration. Set Site URL to the GitHub Pages address and add it under Redirect URLs.
3. **Gemini key** (only for the strategy tournament): get a free key at Google AI Studio and paste it on the site's Admin page.

## Running a class

1. Teach → New class. Share the six-letter class code. Students sign in with their school Google account, enter their student ID once, and join with the code.
2. New game → pick a game and settings → Create.
3. Students open the game, pass the quick check, and (for team games) form and name their own teams.
4. Start game. Use Pause, +30 seconds, End round now, and the Projector view as needed.
5. Download grades (one row per student) or all rounds (one row per student per round).

Admins (set in `private.app_config.admin_emails`) approve other instructors. Teachers with `stockton.edu` addresses are approved automatically; each instructor only sees their own classes.

## Developing locally

Requires Node 22 and a local Postgres 16.

```sh
node --test tests/engine.test.mjs tests/solo.test.mjs tests/partners.test.mjs tests/strategies.test.mjs                  # game logic, assignment scoring
node --test --test-concurrency=1 tests/integration.test.mjs tests/assignment.integration.test.mjs  # full simulated classes against Postgres
PORT=8787 node tools/devserver.mjs                              # local site at http://localhost:8787 (fake sign-in)
```

`tools/devserver.mjs` stands in for Supabase (database calls, engine loop, fake sign-in and a fake translator). Keep `engine.js`, `solo.js` and `bots.js` identical in `site/lib/` and `supabase/functions/_shared/` (a test checks).

Deploy in this order: migrations, edge functions (`engine`, `assignment`), then the website (push to `main`). Avoid deploying while a game is running.

## Files

- `site/` – the website (no build step). `app.js` routes; `views/` holds screens; `lib/engine.js` is shared game logic; `lib/pd.js` and `worker/strategy-worker.js` run strategies in a sandbox.
- `site/lib/rivals.js` – computer rivals in assignments: the market outlook behind the table, best answers and the reference plan (same file in `supabase/functions/_shared/`). `views/reflection.js` – questions after an assignment.
- `site/lib/partners.js` – computer partners in the strategy game assignments (same file in `supabase/functions/_shared/`); `views/partners.js` – their pages. `lib/offers.js` and `views/offers.js` – ultimatum and dictator assignments; the matching is in the database (`private.match_offers`).
- `site/lib/solo.js` – assignment rules: sequences, best answers, scores and hints. `lib/bots.js` – the computer players, used by demo mode. `views/solo.js` – the student's assignment pages.
- `supabase/migrations/` – database schema, security rules and server functions.
- `supabase/functions/engine` – round resolution; `_shared/engine.js` is the pure game engine.
- `supabase/functions/assignment` – plays one student's round (`_shared/solo-runner.js`).
- `supabase/functions/translate-strategy` – Gemini strategy translator.
- `tests/` – unit and integration tests.

## Performance notes
- Screens listen on a private Realtime broadcast channel `session:<id>` (policy on `realtime.messages`: only people who can see the game may listen; there is no insert policy, so only the database sends). `changed` (round/settings/teams) makes everyone reload, spread over 1.5 s; `saved` carries counts and the saver's team, so only that team and the instructor reload. A slow poll (20 s students, 8 s instructor; 6 s if the channel can't connect) is the safety net.
- Publishing packs the site with `tools/build.mjs` (esbuild) into `dist/`: one minified `app.js` including the Supabase library. To check the packed site locally: `node tools/build.mjs --stub` then `SITE_DIR=dist node tools/devserver.mjs`.
- The pg_cron run log is trimmed daily (`econ-games-cleanup`).

