# ScreenTimeController: instructions for Claude

## Keep `docs/` in sync with every change

`docs/` holds the developer docs (architecture, data model, flows, security, i18n, release). They describe
how the code works, so a change to the code can make them wrong. Before you commit or open a PR:

1. List the files your change touches (`git diff --name-only origin/main...HEAD` plus uncommitted work).
2. Find the docs that cover them. [`scripts/doc-map.txt`](scripts/doc-map.txt) maps code paths to docs, and
   [`docs/README.md`](docs/README.md) says what each doc is for. Also search `docs/` for the names you
   changed (functions, fields, constants, file names): `grep -rn "<name>" docs/`.
3. Read those docs and update anything your change made wrong or incomplete: behaviour, precedence,
   field lists, constants, file links, "Where to change it", "Gotchas". Follow the rules under
   "Keeping these docs honest" in `docs/README.md` (link to files, not line numbers).
4. Put doc updates in the **same PR** as the code.
5. If nothing in `docs/` needs to change, say why in the PR body with a line starting
   `Docs: not needed` (e.g. `Docs: not needed (test-only change)`).

Check locally the same way CI does:

```bash
bash scripts/check-docs-updated.sh origin/main
```

If you add a new area of code that a doc covers, add a line for it to `scripts/doc-map.txt`.
