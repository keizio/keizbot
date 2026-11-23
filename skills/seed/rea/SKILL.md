# REA

REA (Reverse Engineer Anything) gives the agent evidence from the artifact itself rather than from source it may not have: it decompiles, inspects packages and installers, compares versions, and explains what a build actually does. The plugin bundles the reverse-engineer-anything skill and registers its own rea MCP server; installing the skill on its own adds instructions only, not the tools. Native analysis drives an existing Hopper, Ghidra, IDA or Kuna install, while JavaScript analysis needs no engine. The project's DISCLAIMER.md limits it to lawful work (security research, malware analysis, CTFs, interoperability, software you own or are authorized to examine) and rules out DRM, license-check and anti-cheat circumvention.

## Subskills

- rea-analysis-optimization
- rea-changelog-update
- rea-ci-tests-audit
- rea-tool-design
- reverse-engineer-anything
- reverse-engineer-anything

Load a subskill with load_skill("REA / <subskill>").
