# AGENTS.md — opencode-go-switcher

- **Stack**: OpenCode Desktop 2.6.3 (Rune) plugin (`src/*.ts`, `gui/plugin.toml` + `gui/*.js`). No build step required for desktop installation.
- **Verification**: Run `npm test && npm run typecheck` before committing.
- **Rules**:
  - Do not introduce a separate token store or duplicate credentials; use OpenCode's native credential activation API.
  - Keep English and Simplified Chinese UI strings in sync.
  - Editing `gui/` changes the plugin file hash (OpenCode Desktop will re-prompt trust).
- **Git Commit**: 提交或推送时，commit message 必须使用中文。
