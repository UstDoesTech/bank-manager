#!/bin/sh
# Films the phone demo of the release and writes demo-out/bank-manager-new-release-demo.mp4 (about 9 minutes of
# drawing in software GL). Needs Chrome (set CHROME to its path if it is not /usr/bin/google-chrome), ffmpeg and Python 3.
# The captions are in art.js and the playthrough in film.js; `film.js preview` writes stills of each scene instead.
set -e
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$here/../../demo-out" && cd "$here/../../demo-out"
node "$here/art.js"
node "$here/film.js" final
python3 "$here/compose.py"
echo "demo-out/bank-manager-new-release-demo.mp4"
