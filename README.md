# waveslite
Waves Lite Wallet

## Deploy to GitHub Pages

The wallet is published with GitHub Pages from the `docs` folder of the `main` branch
and is available at https://wallet.aintcoin.org.

To rebuild the site and publish it:
```
npm run build:gh-pages
git add docs
git commit -m "Update wallet build"
git push
```

`npm run build:gh-pages` bundles the app with Parcel, stages the static site in `docs` and
adds the files GitHub Pages needs: `CNAME` (custom domain) and `.nojekyll`.

`wallet.aintcoin.org` is a `CNAME` DNS record pointing at `aint-coin.github.io` (DNS-only,
managed in the `aintcoin.org` Cloudflare zone), and the same hostname is set in the repository
`CNAME` file and in the GitHub Pages settings of the repository.

