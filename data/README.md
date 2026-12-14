# Expense data

`expenses.json` is deterministic demo data for trying the app and CLI. It is safe to commit.

The browser app stores real data in local storage on your device. For the CLI, the default write target is `expenses.local.json`; that file is excluded by `.gitignore`. Back up important data with the app or `node scripts/expense-cli.mjs` using an explicit output file.

Never commit real expense data to a public repository. If you choose a private repository for backups, confirm its access settings and remember that repository collaborators can read committed files.
