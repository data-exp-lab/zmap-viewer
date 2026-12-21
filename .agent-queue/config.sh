# agent-queue settings for this project, sourced by bash.

REQUIRED_CMDS=(node npm uv)
SETUP_CMD="npm ci --silent --no-audit --no-fund"
TEST_CMD="npm test --silent && npm run build --silent"

EXTRA_ALLOWED_TOOLS=(
  "Bash(npm test*)" "Bash(npm run *)" "Bash(npm install*)" "Bash(npm uninstall*)"
  "Bash(npx vitest *)" "Bash(npx vue-tsc *)" "Bash(npx tsx *)" "Bash(uv run *)"
)

# Relative to the main checkout. A build can contain copies of restricted data.
DENY_PATHS=(dist)

UNSET_ENV=(DATASET)
