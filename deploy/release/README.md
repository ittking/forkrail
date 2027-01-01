# Orbit Linux releases

The first release targets Ubuntu 24.04 on Linux x86_64. The version comes from
`crates/cli/Cargo.toml`. The public site is https://orbit.oopc.cc, the console is
https://console.orbit.oopc.cc, and the application domain is `apps.oopc.cc`.
Installation settings are supplied at runtime, so release archives are not tied
to a particular server.

Run `release.yml` on main with one of these modes.

- `verify` runs offline checks and signs a disposable message in the production environment.
- `build` generates unsigned artifacts from the checked-out commit. It has no production key or release write permission.
- `publish` builds, signs and publishes an existing stable tag that matches the current main commit and CLI version. A matching tag push dispatches the workflow on main. A push to main alone does not publish.

Configure the GitHub `production` environment to allow deployments from main
only, with an environment secret named `ORBIT_RELEASE_KEY_PK8`. Its value is the
standard base64 encoding of the binary Ed25519 PKCS#8 private key. Keep the key
and any backups out of source control. The signer checks the derived public key
against `release-key.pub` before signing. The build and publishing jobs do not
receive this secret.

`base.py` and `tools.py` assemble the server filesystem and on-demand packs
from their declared inputs. Tool archives are content-addressed assets in the
separate `tools` release. Existing tools are reused only when their remote
digest matches. A versioned draft is promoted to Latest only after GitHub
reports all expected assets with matching sizes and SHA-256 digests. Orbit
history is identified by the `orbit-latest.json` marker on published stable
releases. Failed API requests abort. An empty successful Orbit history is a
first release. If a publication fails after creating a draft, inspect it before
any retry. The workflow intentionally refuses to replace an existing draft.

OpenSSL signs the exact checksum bytes with Ed25519. Each signature is the
standard base64 encoding of 64 raw bytes followed by a newline. The server
checksum contains the versioned filename expected by Rust, even though the
download has a stable filename. `SHA256SUMS` also records the tool pack and
installer digests.

Run local release checks with Python 3.11 or newer and OpenSSL 3.

```sh
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s deploy/release -p 'test_*.py'
```
