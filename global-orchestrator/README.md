# Panther Global Orchestrator

A Hybrid Development Orchestrator for Panther Visuals Dashboard. Combines Node.js, OpenCode, and automated quality gates to manage the full software development lifecycle.

## Architecture

```
global-orchestrator/
  cli.js                    # CLI entry point
  package.json              # Orchestrator package definition
  src/
    core/                   # Core orchestration engine
      orchestrator.js       # Main orchestrator class
      task-manager.js       # Task CRUD and dependency tracking
      scheduler.js          # Dependency-aware task scheduling
    intelligence/           # Project intelligence
      scanner.js            # Repository file scanner
      dependency-analyzer.js # Import/dependency analysis
      context-builder.js    # Builds task context from repo state
    planning/               # Requirement processing
      requirement-parser.js # Natural language → structured spec
      planner.js            # Task planning and cycle detection
    agents/                 # OpenCode integration
      opencode-adapter.js   # OpenCode CLI adapter
      agent-manager.js      # Agent session management
    execution/              # Task execution
      executor.js           # Task execution with retries
      task-lock.js          # File-based task locking
      process-runner.js     # Safe subprocess execution
    quality/                # Quality assurance
      test-runner.js        # Test execution
      regression-engine.js  # Baseline comparison
      security-checks.js    # Security validation
    reporting/              # Report generation
      report-generator.js   # Task and summary reports
    safety/                 # Safety and approval gates
      command-validator.js  # Command allowlisting
      approval-manager.js   # Approval workflow
      secret-redactor.js    # Secret redaction
    storage/                # Persistent state
      database.js           # JSON file-based state store
  config/
    orchestrator.json       # Configuration
  state/                    # Persistent state (JSON files)
  reports/                  # Generated reports
  tests/                    # Orchestrator tests
```

## CLI Commands

| Command | Description |
|---------|-------------|
| `node cli.js init` | Initialize and show orchestrator status |
| `node cli.js status` | Show detailed orchestrator status |
| `node cli.js scan` | Scan repository structure and modules |
| `node cli.js plan "request"` | Create a task plan from a natural language request |
| `node cli.js run <task-id>` | Execute a task |
| `node cli.js verify <task-id>` | Verify a task (run tests, check regressions) |
| `node cli.js history` | Show task execution history |
| `node cli.js report <task-id>` | Generate a detailed task report |
| `node cli.js resume` | Resume interrupted tasks |
| `node cli.js opencode-status` | Check OpenCode availability |

## Features

- **Project Intelligence**: Scans repository, builds module inventory, analyzes dependencies
- **Requirement Processing**: Converts natural language requests into structured task specifications
- **Planning Engine**: Dependency-aware task planning with cycle detection
- **OpenCode Integration**: Real OpenCode CLI agent execution with session tracking
- **Execution Engine**: Task locking, retry logic, dependency ordering, state persistence
- **Quality Engine**: Unit test execution, regression detection, security checks
- **Persistent State**: JSON file-based state that survives restarts
- **Reporting**: Task reports, execution summaries, regression reports
- **Safety**: Command allowlisting, secret redaction, audit logging

## State Persistence

Task state is stored in JSON files under `global-orchestrator/state/`. State survives process restarts. The `resume` command recovers interrupted tasks.

## Security

- Commands are validated against an allowlist
- Dangerous patterns (rm -rf, sudo, etc.) are blocked
- Secrets are redacted from all output
- Sensitive paths (.env, credentials) are protected
- Destructive operations require explicit approval

## OpenCode Integration

The orchestrator uses `opencode run --session <id> --format json --prompt <message>` to execute tasks through OpenCode. OpenCode v2.4.4 must be installed and available on PATH.

## Quick Start

```bash
# Initialize
node cli.js init

# Check OpenCode availability
node cli.js opencode-status

# Scan the repository
node cli.js scan

# Create a task plan
node cli.js plan "Inspect package.json and generate a dependency report"

# Run the task
node cli.js run <task-id>

# Verify results
node cli.js verify <task-id>

# View history
node cli.js history
```