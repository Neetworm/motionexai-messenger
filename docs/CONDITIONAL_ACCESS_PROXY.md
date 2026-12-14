# Conditional access behind a self-hosted proxy

Conditional access evaluates the API socket's remote address by default. Forwarded client addresses are ignored unless `ACCESS_TRUSTED_PROXY_CIDRS` names the immediate proxy peers the API is configured to trust. The default is empty, which keeps direct local development fail closed against spoofed forwarding headers.

For a free self-hosted reverse proxy:

1. Keep the API listener private and firewall it so only the reverse proxy can reach it.
2. Configure the proxy to remove inbound `Forwarded` and `X-Forwarded-For` values supplied by clients, then write its own canonical client address chain.
3. Set `ACCESS_TRUSTED_PROXY_CIDRS` to the proxy's exact stable IPv4/IPv6 address ranges. Do not use `0.0.0.0/0`, `::/0`, or a whole LAN unless every address in that range is an administratively trusted proxy.
4. Apply the same network path for REST and Socket.IO, then verify the observed address and spoofed-header rejection before enabling a tenant allowlist.
5. Keep an isolated operator recovery route and verify that the tenant owner can be restored without granting access to other tenants.

This supports network allowlists through an explicitly trusted proxy. It does not attest a hardware device, enforce a virtual-machine-only client, or revoke every Keycloak-wide identity-provider session. An unset trusted-proxy list preserves direct-peer behavior.
