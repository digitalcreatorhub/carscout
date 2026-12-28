# CarScout: rules for anyone changing the app

- The users are in Latvia (Riga) and buy a car there. Owner's decision, 28 Dec 2026: people paste only ss.lv / ss.com links, and everything the
  app reads must be official, free and without prohibitions. The server opens only ss.com / ss.lv (SERVER_OK in worker/worker.js); a link of any
  other site is answered `bookmark_only` and nothing is fetched. A car abroad can still come in as a screenshot or text: then keep the older rule
  (compare it with its own country first, the Latvian price next to it).
- Prices in Europe come from open data only: EuroCarIndex (/api/europe, licence CC BY 4.0: the source, the date, the licence and the link must stay
  visible next to the figures; one question per car check, cached for a day, never crawled) and the Eurostat index CP07112 (/api/priceindex). They
  are medians of dealer asking prices, not lists of ads: never call them "similar ads". An ss.lv car
  is judged by Latvia; only with fewer than 5 similar Latvian ads by Europe, and then the app says so, marks it approximate and never says "suspicious".
- Before adding any source, read its terms of use and robots.txt. If they forbid automated reading, do not add it. Known to forbid it: AutoScout24,
  autoportaal.ee, autogidas.lt, otomoto.pl, kleinanzeigen.de, vincheck.it.com. The CarScout bookmark (POST /api/import) is no longer offered.
- "Suspiciously cheap" and the scam price signal only with 8+ similar ads in the car's own country.
- Every verdict says what it was compared with (market, number of ads, typical price and range).
- Only free services. No CAPTCHA or anti-bot bypassing.
- Daily checks: .github/workflows/selfcheck.yml runs tools/selfcheck.mjs (real ads through the worker) and
  tools/logiccheck.mjs (fixed scenarios in the live app). Add a scenario there for every logic bug that is fixed.
- Time on sale ("how long such cars stay on ss.lv") is measured, never guessed: the worker cron re-checks ads and
  tools/lifecheck.mjs (Node 22, offline, runs on every push) tests it on a real SQLite database. Show a figure only
  when there are enough ads that left (8+, 6+ per price group); "left" means gone from the site, not necessarily sold.
- Offline checks (.github/workflows/lifecheck.yml, Node 22, no network, on every push and pull request): lifecheck
  (time on sale), ratecheck (request limits of the worker), dbcheck (daily database clean-up), photocheck (the
  /api/photogen endpoint: a vision model picks the generation from two photos, with a fake AI), accountcheck (accounts: sign in with Google, synced lists), parsercheck (readers of
  ss.com, AutoScout24, autoplius, autoportaal, autouncle.de, kleinanzeigen.de, pkw.de, the generic reader, and the small helper functions). Run all six
  before changing worker/worker.js. The pages in parsercheck are built from what each reader looks for, not saved
  copies of live pages: when a site changes its markup and the daily selfcheck reports a reader failing, put the
  smallest piece of the failing page into a builder in tools/parsercheck.mjs and add the expected values.
- README.md describes the parts, the /api/... addresses, the checks and the workflows. tools/readmecheck.mjs (offline, in
  lifecheck.yml) fails when an address of worker/worker.js, a file in tools/ or a workflow is missing from the README, or the README names an
  address the worker no longer answers. Whenever you add or remove one of those, update README.md in the same pull request.
- The worker limits requests per address (RL_LIMIT in worker.js, best effort, per server instance) and cleans old rows
  out of the database once a day from the cron (ss.com and VIN ads are kept a year, other ads 120 days). Change those
  numbers only together with ratecheck / dbcheck: the free D1 plan allows 100 000 rows written a day.
