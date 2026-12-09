# Contributing to RiffKernel

RiffKernel has a shared Rust DSP crate, a native CLI, a bounded WASM adapter, and a Vanilla TypeScript/Vite browser application. The browser runs DSP in an AudioWorklet and supports an optional loopback-only Community server. See the [architecture](docs/web-architecture.md) and [README](README.md).

## Develop and test

Use Node 24+, npm and Rust 1.97+. CI uses Rust 1.97.1. Install the WASM target and the Rust formatting and lint components.

```sh
rustup target add wasm32-unknown-unknown
rustup component add rustfmt clippy
cargo fetch --locked
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
cargo test --workspace --release --locked
cargo clippy --locked -p riff-wasm --target wasm32-unknown-unknown -- -D warnings

cd apps/riff-web
npm ci --ignore-scripts
npm run lint
npm run build
npm test
npx --no-install playwright install --with-deps chromium firefox
bash scripts/test-browser-ci.sh chromium smoke
bash scripts/test-browser-ci.sh chromium
bash scripts/test-browser-ci.sh firefox
```

Run `npm run dev` for Studio and `npm run community` after building for the optional local server. The browser runner starts its own servers and Community store. Stop any process already using the test ports before running it. Tests use approved DI and synthetic fixtures with no physical microphone access. Use the [hardware test checklist](README.md#volunteer-hardware-testing) for voluntary hardware observations.

## Submit a change

1. Open an issue with the relevant form and reproducible evidence. Use the [private reporting process](SECURITY.md) for security issues. Discuss large design or architecture changes before implementation.
2. Fork the repository, create a focused branch, run the relevant checks, and open a pull request against `main`. Explain the problem, trade-offs, and test results. Follow repository formatting and naming conventions.
3. Keep changes scoped and respond to maintainer review. CI and owner review support a maintainer decision. Dependency updates and contributions are reviewed before merging.

DSP or WASM changes need numerical regression evidence. Audio safety changes need actual Chromium and Firefox evidence. Include relevant screenshots or short recordings for UI changes, using synthetic or approved audio. Preserve preset JSON and portable-link compatibility unless a change is explicitly approved. Justify every new dependency. New audio assets need source, license, attribution, and a record of edits. Branding changes require founder approval.

Responsible AI assistance is welcome. You are accountable for understanding, testing, licensing, and maintaining every submitted change. Unreviewed AI bulk changes, fabricated results, unnecessary dependencies, unrelated rewrites, and low-quality automated submissions are declined.

Contribute only material you have authority to license. Original source contributions are offered under **MIT OR Apache-2.0**. Third-party audio and branding have [separate terms](BRAND.md). Preserve upstream notices and keep secrets, personal information, and private QA material out of contributions. Follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Maintainer setup on GitHub

Pull requests require the Chromium production smoke test for WASM/AudioWorklet startup and audio safety. The nightly or manually triggered **Nightly qualification** workflow runs the full Chromium and Firefox suites, offline checks, 600-second endurance tests, and build reproducibility.

1. After the hosted checks pass on `main` and on a trial pull request, open **Settings → Rules → Rulesets → New branch ruleset**, set it to **Active**, and target `main`. Require pull requests, resolved conversations, and the **Required quality gates** and **Locked dependency advisories** checks from GitHub Actions. Require the branch to be up to date and block force pushes and deletion. On a public repository with a working dependency graph, also require **Dependency delta review** after it has appeared on a trial PR.
2. Keep CODEOWNERS review requests enabled. The sole maintainer reviews external patches. Leave required approvals at zero and mandatory code-owner approval off while the maintainer is the only reviewer, so founder-authored PRs can still merge through required CI. With a second eligible reviewer, require one approval and dismiss stale approvals on new pushes. Require code-owner approval only after a second eligible maintainer is listed as a code owner for the same protected paths.
3. Under **Settings → General → Pull Requests**, enable squash merging and turn off merge commits, rebase merging, and auto-merge. Under **Settings → Actions → General**, require approval for workflows from outside collaborators and keep default token permissions read-only. Review changes to workflows, scripts, lockfiles and tests before approving a fork run.
4. Under **Settings → Advanced Security**, enable private vulnerability reporting, the dependency graph and Dependabot alerts. Enable secret scanning and push protection where available. Review dependency licenses in PRs and resolve alerts deliberately. Keep release and deployment credentials out of CI.

[Rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets) · [Actions settings](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository) · [Repository security settings](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-security-and-analysis-settings-for-your-repository)
