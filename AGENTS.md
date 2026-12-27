# schedule

Scheduling service behind schedule.theor.net

- `just --list` shows the tasks. `just check` runs everything CI runs.
- Tools come from the families in `flake.nix`, which `theoryzhenkov/repo.nix_project` defines. Add a tool only this project needs through `mkProject`'s `shell` argument.
- Specs live in `docs/` and follow SPECial, configured in `special.conf.toml`.
