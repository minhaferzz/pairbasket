# Security

PairBasket stores pairing codes, which are effectively the keys to someone's smart home. Reports of security problems
are very welcome.

## Reporting a problem

Please report it privately, not in a public issue:

1. Open the repository's **Security** tab.
2. Choose **Report a vulnerability**.

That sends a private report that only the maintainers can see. If you'd rather not use GitHub, email
**security@pairbasket.com** instead.

Include what you can:

- what an attacker could do;
- the steps or a request that shows it;
- the version or commit;
- the setup (`AUTH_MODE`, behind a proxy or not, Docker or Unraid).

PairBasket is maintained by volunteers, so responses are best effort. You'll get an acknowledgement, and a fix is
released as soon as one is ready. You'll be credited in the release notes unless you'd rather not be.

## Supported versions

Fixes go into the latest release and the `latest` Docker image. Please update before reporting, in case it's already
fixed.

## What's in scope

- The server and its API, the web app, the mobile app, and the Docker image.
- Anything that gets past `AUTH_MODE=apikey` or `proxy`: reading or changing the vault without the key, a phone's key
  doing more than it should, or a pairing code doing more than connect one phone.
- Reaching files outside PairBasket's data folder, or running code on the server.

`AUTH_MODE=none` is open by design to anyone who can reach the port, so that alone isn't a vulnerability (the README
says so). Ways around its DNS-rebinding guard are in scope.
