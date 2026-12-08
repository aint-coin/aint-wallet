#!/usr/bin/env bash
#
# Builds the wallet and stages the static site in ./docs so that it can be
# published with GitHub Pages (branch main, folder /docs).
#
set -euo pipefail

cd "$(dirname "$0")/.."

SRC_DIR=".build"
DIST_DIR="dist"
DOCS_DIR="docs"

# Parcel writes its output into DIST_DIR, so the translated sources used as the
# bundle entry have to live outside of it.
rm -rf "$SRC_DIR" "$DIST_DIR" "$DOCS_DIR"
cp -R src "$SRC_DIR"
static-i18n -l en -i en -o ./"$SRC_DIR" ./src/
parcel build ./"$SRC_DIR"/index.html --dist-dir "$DIST_DIR" --public-url ./ --no-source-maps

# Custom domain of the published site (served from the domain root)
cp CNAME "$DIST_DIR"/CNAME
# Locales are fetched at runtime, so they must stay next to index.html
cp -R src/locales/ "$DIST_DIR"/
# Do not run the Jekyll pipeline over the published files
touch "$DIST_DIR"/.nojekyll

cp -R "$DIST_DIR" "$DOCS_DIR"
rm -rf "$SRC_DIR"

echo "GitHub Pages site staged in ./$DOCS_DIR"
