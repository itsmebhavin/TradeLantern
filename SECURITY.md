# Security

## Reporting a problem

Please report security problems privately, through **Security → Report a vulnerability** on the
project's GitHub page, not in a public issue. Do not include real portfolio data.

## Running it safely

- The app holds your full financial history. Keep it on your home network or behind a VPN, or put it
  behind a reverse proxy with HTTPS. It does not encrypt traffic itself.
- Everything private is in the data folder: the database, `secret.key` and `backups`. Only the app's own
  user can open it. The database is not encrypted, so treat the folder and every backup as confidential.
- Passwords are stored as salted scrypt hashes, and session tokens as hashes. API keys are encrypted
  with `secret.key`.
- After 10 wrong passwords for a username from one address, that address has to wait 15 minutes to try it again.
- Create your own account right after installing: the first account becomes the admin. Sign-up then
  closes unless you set `ALLOW_SIGNUP=true`.
- Set `AUTH_PROXY_HEADER` only if the app can be reached solely through that proxy. Anyone who can
  reach it directly could otherwise sign in as any user.
- Market data providers (Yahoo, and CNBC or Finnhub if turned on) see the tickers the app asks for,
  not your shares, amounts or accounts.
