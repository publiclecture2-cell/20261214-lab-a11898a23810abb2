#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")"
mkdir -p .worker-assets/private .worker-assets/card-news/assets
sed -e '/href="\/motion\//d' -e '/href="\/video"/d' index.html > .worker-assets/index.html
cp admin-ui/{login.html,editor.html,login.js,admin.css,admin.js} .worker-assets/private/
mkdir -p .worker-assets/private/seed
cp admin-ui/seed/{project.json,card-*.webp} .worker-assets/private/seed/
cp card-news/{index.html,editor.js,style.css,defaults.json} .worker-assets/card-news/
cp card-news/assets/card-*.webp .worker-assets/card-news/assets/
