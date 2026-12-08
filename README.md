# waveslite
Waves Lite Wallet

## Deploy to GitHub Pages

The wallet is published with GitHub Pages from the `docs` folder of the `main` branch
and is available at https://app.aintcoin.org.

To rebuild the site and publish it:
```
npm run build:gh-pages
git add docs
git commit -m "Update wallet build"
git push
```

`npm run build:gh-pages` bundles the app with Parcel, stages the static site in `docs` and
adds the files GitHub Pages needs: `CNAME` (custom domain) and `.nojekyll`.

`app.aintcoin.org` is a `CNAME` DNS record pointing at `aint-coin.github.io` in the
`aintcoin.org` Cloudflare zone, and the same hostname is set in the repository `CNAME` file and
in the GitHub Pages settings of the repository.

The record is proxied through Cloudflare (orange cloud), so the site is served over HTTPS with
the Cloudflare edge certificate for `aintcoin.org` and the HTTP → HTTPS redirect is handled by a
Cloudflare Redirect Rule in the `http_request_dynamic_redirect` phase:

```
(http.host eq "app.aintcoin.org" and not ssl) -> 301 https://app.aintcoin.org<path>
```

GitHub Pages' own "Enforce HTTPS" switch is left off because the page is fronted by Cloudflare,
which terminates TLS and upgrades plain HTTP requests.

