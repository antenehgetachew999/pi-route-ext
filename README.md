# Copperline Pi Model Router (`route-ext`)

Cost- and policy-aware model routing plugin for `@earendil-works/pi-coding-agent` (`1.8.0`).

## Architecture
- **Spec**: [spec/00-constitution.md](spec/00-constitution.md), [spec/01-requirements.md](spec/01-requirements.md), [spec/02-architecture.md](spec/02-architecture.md)
- **Policy**: [policy/policy.yaml](policy/policy.yaml), [policy/prices.json](policy/prices.json)
- **Interim world & scenarios**: [interim/world/](interim/world/), [interim/scenarios/](interim/scenarios/), [interim/ADMISSION.md](interim/ADMISSION.md)

## Setup & Install (Placeholder — Final Submission)
```bash
# Container setup (see Dockerfile, VERSIONS.md, .env.example)
docker build -t trp2-pi .
docker run --rm -it --env-file .env -v "$(pwd):/workspace" trp2-pi

# Plugin install & test commands (to be filled during final build)
# npm install
# npm test
```
