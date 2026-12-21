"""Puts spell icons into src/spells.json, cut from an installed Tibia client (the wikis turn scripts away).

    python -I scripts/spell-icons.py <client>/packages/Tibia/bin/graphics_resources.rcc

The client keeps all spell icons side by side in one picture, without names. ICONS says which place belongs to which
spell, checked picture by picture against TibiaWiki. A client update can move them: the script then stops.
Needs Pillow. Reads the client's file and changes nothing there.
"""
import base64, io, json, struct, sys, zlib
from pathlib import Path
from PIL import Image

SHEET = '/images/spells/spell-icons-32x32.png'
COUNT = 201  # icons in the picture when ICONS was checked
ICONS = {
    'exevo dis flam hur': 125, 'exevo flam hur': 43, 'exevo frigo hur': 44, 'exevo fur frigo': 197,
    'exevo fur tera': 198, 'exevo gran flam hur': 102, 'exevo gran frigo hur': 45, 'exevo gran mas flam': 48,
    'exevo gran mas frigo': 49, 'exevo gran mas tera': 47, 'exevo gran mas vis': 51, 'exevo gran vis lux': 41,
    'exevo infir flam hur': 128, 'exevo infir frigo hur': 132, 'exevo mas san': 39, 'exevo max mort': 154,
    'exevo mort ora': 192, 'exevo tempo mas san': 152, 'exevo tera hur': 46, 'exevo ulus frigo': 150,
    'exevo ulus tera': 151, 'exevo vis hur': 42, 'exevo vis lux': 40, 'exori': 20, 'exori amp kor': 149,
    'exori amp pug': 175, 'exori amp vis': 50, 'exori con': 17, 'exori dir moe': 186, 'exori dir san': 185,
    'exori flam': 25, 'exori frigo': 31, 'exori gran': 21, 'exori gran con': 58, 'exori gran flam': 26,
    'exori gran frigo': 32, 'exori gran ico': 23, 'exori gran mas nia': 180, 'exori gran mas pug': 174,
    'exori gran nia': 178, 'exori gran pug': 171, 'exori gran tera': 35, 'exori gran vis': 29, 'exori hur': 18,
    'exori ico': 22, 'exori ico scu': 195, 'exori infir amp pug': 183, 'exori infir con': 156,
    'exori infir min': 157, 'exori infir nia': 176, 'exori infir pug': 169, 'exori infir tera': 133,
    'exori infir vis': 129, 'exori mas': 24, 'exori mas amp pug': 184, 'exori mas nia': 179, 'exori mas pug': 172,
    'exori max flam': 27, 'exori max frigo': 33, 'exori max tera': 36, 'exori max vis': 30, 'exori med pug': 173,
    'exori min': 19, 'exori min flam': 123, 'exori moe ico': 16, 'exori mort': 37, 'exori nia': 177,
    'exori pug': 170, 'exori san': 38, 'exori scu': 196, 'exori tera': 34, 'exori vis': 28, 'utori flam': 54,
    'utori kor': 56, 'utori mort': 53, 'utori pox': 57, 'utori san': 52, 'utori vis': 55,
}

rcc = Path(sys.argv[1])
blob = rcc.read_bytes()
assert blob[:4] == b'qres', 'not a Qt resource file'
version, tree, data, names = struct.unpack('>IIII', blob[4:20])
node = 22 if version >= 2 else 14

def find(index, path):
    """Contents of the file at path, below the directory entry at index."""
    for part in path.strip('/').split('/'):
        count, first = struct.unpack('>II', blob[tree + index * node + 6:][:8])
        for index in range(first, first + count):
            at = names + struct.unpack('>I', blob[tree + index * node:][:4])[0]
            length = struct.unpack('>H', blob[at:at + 2])[0]
            if blob[at + 6:at + 6 + 2 * length].decode('utf-16-be') == part:
                break
        else:
            raise SystemExit(f'{path} is not in {rcc.name}')
    flags = struct.unpack('>H', blob[tree + index * node + 4:][:2])[0]
    at = data + struct.unpack('>I', blob[tree + index * node + 10:][:4])[0]
    body = blob[at + 4:at + 4 + struct.unpack('>I', blob[at:at + 4])[0]]
    assert not flags & 4, 'zstd packing is not supported'
    return zlib.decompress(body[4:]) if flags & 1 else body

sheet = Image.open(io.BytesIO(find(0, SHEET))).convert('RGBA')
assert sheet.width == COUNT * 32, f'the client now has {sheet.width // 32} icons, check ICONS again'

file = Path(__file__).resolve().parent.parent / 'src' / 'spells.json'
spells = json.loads(file.read_text(encoding='utf-8'))
for words, row in spells.items():
    row[1] = ''
    i = ICONS.get(words)
    if i is None:
        continue
    png = io.BytesIO()
    sheet.crop((i * 32, 0, i * 32 + 32, 32)).save(png, 'PNG', optimize=True)
    row[1] = 'data:image/png;base64,' + base64.b64encode(png.getvalue()).decode()
file.write_text(json.dumps(spells, indent=1, ensure_ascii=False) + '\n', encoding='utf-8', newline='\n')
print(f"{len(spells)} spells, without an icon: {', '.join(row[0] for row in spells.values() if not row[1]) or 'none'}")
