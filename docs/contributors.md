---
title: "Contributors"
description: "Meet the maintainers and find the community’s contributions on GitHub."
---

# Contributors

The content on this site is maintained by the Solutions Architects from the
AWS observability team with support from the AWS service teams and other
volunteers from across the organization.

We build patterns that help teams understand how self-managed AI, managed agents and application services behave using AWS and open-source observability services.

The core team includes the following people.

* Elamaran Shanmugam
* Imaya Kumar Jagannathan
* Kevin Lewin
* Michael Hausenblas
* Mikhail Shapirov
* Rodrigue Koffi

We welcome the wider open source community and thank [those who contribute](https://github.com/aws-observability/cdk-aws-observability-accelerator/graphs/contributors)
to this project.

See the [project license](https://github.com/aws-observability/cdk-aws-observability-accelerator/blob/main/LICENSE) for the MIT No Attribution terms. The [font notices](assets/fonts/LICENSE.txt) accompany the typefaces used on this site.

## Update an architecture diagram

Edit the topology and its connections in `tools/architecture/render.py`, then run `python3 tools/architecture/render.py` from the repository root. Commit the regenerated SVGs with the source change. Run `python3 tools/architecture/render.py --check` to verify the published artwork.

After changing a CDK pattern, run `npm ci` and `node tools/architecture/inventory.cjs` from the root to regenerate the guide inventories. Use `node tools/architecture/inventory.cjs --check` to compare the committed inventories with synthesized configurations. The verifier supplies example cluster, hosted-zone and pipeline inputs locally.
