# PennyPal 🐷

A playful, privacy-first expense tracker with a static website, weekly and monthly reports, spending charts, savings insights, a local CLI, and GitHub Copilot agents and skills.

## Try it locally

Requires Node.js 20 or newer. No install or build step is needed.

```sh
npm start
```

Open [http://localhost:8080](http://localhost:8080). The site starts with an empty local account; choose **Load friendly sample data** to explore the charts and reports.

## Your privacy

- The browser app stores expenses and preferences in this browser's local storage. It does not send them to a server.
- GitHub Pages is public. The committed `data/expenses.json` contains demo data only.
- CLI writes go to the git-ignored `data/expenses.local.json` by default. Keep real expenses out of public repositories.
- Export a backup from Settings before clearing browser data or switching devices.
- GitHub Copilot agents can read files in the repository when you ask them to analyze expenses. Keep real data local or use a private repository with access you trust.

## Features

- Add, edit, search, and delete expenses; import JSON or CSV and export backups.
- Explore spending patterns with category, monthly trend, and calendar activity visualizations.
- Review weekly and monthly reports with budget tracking, recurring expenses, forecasts, and data-based savings suggestions.
- Customize currency, locale, monthly income, budgets, category limits, and theme.
- Run the same analytics from the command line or use the included Copilot agents and skills.

## CLI

Run commands from the repository root. Read commands use `data/expenses.local.json` if present, otherwise the demo file. `--file` or `EXPENSES_FILE` can select another backup.

```sh
npm run summary
npm run weekly -- --week 2026-12-07
npm run monthly -- --month 2026-11
npm run insights
node scripts/expense-cli.mjs search --category groceries --from 2026-12-01 --sort amount
node scripts/expense-cli.mjs recurring
node scripts/expense-cli.mjs forecast --month 2026-12
node scripts/expense-cli.mjs add --date 2026-12-14 --amount 12.50 --category dining --note "Lunch"
node scripts/expense-cli.mjs validate
node scripts/expense-cli.mjs reports
```

Add `--today YYYY-MM-DD` for reproducible reports or `--format json` for structured output. `--format markdown` is available for weekly and monthly reports. See `node scripts/expense-cli.mjs --help` for all commands.

To create or refresh demo data:

```sh
npm run seed
```

The seed command refuses to overwrite a file containing non-demo entries unless you pass `--force`.

## GitHub Pages

1. Push this repository to GitHub and make sure the default branch is named `main` (or update `.github/workflows/pages.yml`).
2. In **Settings → Pages**, select **GitHub Actions** as the build and deployment source.
3. Push to `main` or run **Deploy PennyPal to GitHub Pages** from the Actions tab. The workflow tests the project and publishes only `site/`.

Alternatively, with `gh` authenticated and `OWNER/REPO` replaced:

```sh
gh api -X POST repos/OWNER/REPO/pages -f build_type=workflow
```

## Copilot agents and skills

The repository includes:

- Agents: `expense-analyst`, `savings-coach`, `report-writer`, and `expense-logger`.
- Skills: `query-expenses`, `weekly-report`, `monthly-report`, `savings-advisor`, and `log-expense`.

Ask Copilot to use the relevant agent or skill for expense questions. The guidance requires using the tested CLI for calculations; CLI writes default to a git-ignored local data file.

## Reports and tests

```sh
node scripts/expense-cli.mjs reports
node --test
```

`reports/` contains generated Markdown reports and an index. The scheduled report workflow refreshes them from the committed demo data (or from data you intentionally commit). Do not use it with private expense data in a public repository.

## Third-party notice

The chart library at `site/js/vendor/chart.umd.js` is Chart.js 4.6.3, distributed under the MIT License. See the license notice in the vendored file and [Chart.js](https://www.chartjs.org/).
