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

The Home Assistant connection (Settings › Integrations › Home Assistant) makes the server connect to an address someone
signed in types, which can be anywhere the server can reach, including its own network. Only that connection's
WebSocket to `/api/websocket` is made, and only when asked. Until the far end asks for a token as Home Assistant does,
every failure gets the same answer, and connections out are limited to 2 at once and 20 a minute, so the address can't
be used to map what else is listening. Its access token is kept in the database on the server, in plain text since
PairBasket needs it to connect; it isn't in backups or the snapshot taken before a schema migration (it's taken out of
each database copy), `vault.json` or the phone sync, and the API never sends it back. A saved token is only sent to
the address it was saved with. With an `http://` address, the token goes to Home Assistant unencrypted, like Home
Assistant's own sign-in over that address: use `https://` when the network between the two isn't trusted. Getting the
token out, or making the server send it elsewhere, is in scope.
