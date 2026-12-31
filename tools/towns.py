#!/usr/bin/env python3
"""Makes towns/<country>.txt from GeoNames (https://www.geonames.org, CC BY 4.0). Usage: towns.py FOLDER, holding cities500.txt, admin1CodesASCII.txt and admin2Codes.txt
=code<TAB>region name (code/code: a county or province inside it)        then, one town per line:        name<TAB>latitude<TAB>longitude<TAB>region code<TAB>other names, separated by |"""
import collections, os, re, sys, unicodedata
src, out = sys.argv[1], os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'towns')
bare = lambda s: ''.join(c for c in unicodedata.normalize('NFD', s) if not unicodedata.combining(c)).lower()
regions, towns, used = collections.defaultdict(dict), collections.defaultdict(list), set()
for line in open(f'{src}/admin1CodesASCII.txt', encoding='utf-8'):
    code, name, *_ = line.rstrip('\n').split('\t')
    country, region = code.split('.', 1)
    regions[country][region] = name
for line in open(f'{src}/admin2Codes.txt', encoding='utf-8'):
    code, name, *_ = line.rstrip('\n').split('\t')
    country, region, part = code.split('.', 2)
    regions[country][f'{region}/{part}'] = name
for line in open(f'{src}/cities500.txt', encoding='utf-8'):
    f = line.rstrip('\n').split('\t')
    name, ascii_, more, lat, lng, kind, country, region, people = f[1], f[2], f[3].split(','), float(f[4]), float(f[5]), f[7], f[8], f[10], int(f[14] or 0)
    if kind in ('PPLH', 'PPLQ', 'PPLW', 'PPLCH'): continue  # gone
    if f'{region}/{f[11]}' in regions[country]: region += '/' + f[11]; used.add((country, region))
    seen, others = {bare(name)}, []
    for n in ([ascii_] + more) if people >= 5000 else [ascii_]:
        b = bare(n)
        if b in seen or len(n) < 3 or re.search(r'[^\x20-\u024f\u1e00-\u1eff’]', n) or re.fullmatch(r'[A-Z]{3}', n) or '|' in n: continue
        seen.add(b); others.append(n)
        if len(others) >= (60 if people >= 100000 else 12): break
    towns[country].append((-people, f'{name}\t{lat:.2f}\t{lng:.2f}\t{region}' + (f'\t{"|".join(others)}' if others else '')))
for country, list_ in towns.items():
    with open(f'{out}/{country}.txt', 'w', encoding='utf-8', newline='\n') as o:
        for code, name in sorted(regions[country].items()):
            if '/' in code and (country, code) not in used: continue
            o.write(f'={code}\t{name}\n')
        for _, line in sorted(list_): o.write(line + '\n')
print(len(towns), 'countries,', sum(map(len, towns.values())), 'towns')
