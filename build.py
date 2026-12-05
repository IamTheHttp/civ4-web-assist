#!/usr/bin/env python3
"""Builds index.html: inlines the scripts in src/ and src/BTS.schema into src/template.html.

Usage:  python3 build.py
The output is one self-contained HTML file. It works from disk and on GitHub Pages.
"""
from pathlib import Path

here = Path(__file__).resolve().parent
src = here / 'src'


def read(name):
    return (src / name).read_text(encoding='utf-8')


schema = read('BTS.schema')
if '</script' in schema.lower():
    raise SystemExit('BTS.schema contains </script, which would end the inline block')

html = read('template.html')
for marker, name in [('/*INFLATE*/', 'inflate.js'), ('/*XML*/', 'xml.js'), ('/*SCHEMA*/', 'schema.js'),
                     ('/*CIV4SAVE*/', 'civ4save.js'), ('/*RULES*/', 'rules.js'),
                     ('/*BTS_SCHEMA*/', 'BTS.schema')]:
    if marker not in html:
        raise SystemExit(f'marker {marker} missing from template.html')
    html = html.replace(marker, read(name))

out = here / 'index.html'
out.write_text(html, encoding='utf-8')
print(f'wrote {out} ({len(html):,} bytes)')
