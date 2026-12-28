#!/bin/sh
set -eu
mkdir -p public/glass tmp
c++ -std=c++17 -O3 -ffast-math -I/opt/homebrew/include -L/opt/homebrew/lib scripts/glass.cpp -lpng -o tmp/glass
if [ "$#" -eq 0 ]; then
  tmp/glass 0 149 1250 4
  tmp/glass 150 419 1580 4
else
  for frame in "$@"; do tmp/glass "$frame" "$frame" 820 4; done
fi
