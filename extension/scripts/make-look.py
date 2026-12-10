#!/usr/bin/env python3
"""Makes the piece sets and boards the extension ships (extension/look/) from
the finished renders in chess-sets/, and src/look-catalog.js, the list the
extension and its settings page read.

    python3 extension/scripts/make-look.py

Needs Pillow with WebP (pip install pillow). The pictures are not redrawn or
recoloured, only made smaller:

- Pieces: the 512 px renders become 256 px WebP (quality 90). Lichess's board
  is 872 CSS px wide in a 1920 px window, so a square is 109 CSS px, 218
  screen pixels on a Retina display (about 250 at the largest board Lichess
  draws there). 256 px covers that without scaling up; quality 90 is not told
  apart from the PNG even at 3x zoom, and a piece is about 14 KB instead of
  150 KB.
- Boards: the 1600 px JPEGs (8x8 squares baked in) become WebP (quality 90),
  a third of the size. The board is drawn up to about 1750 screen pixels.
- Coordinates: each board's average light and dark square colours, so
  Lichess's coordinates (dark on light squares, light on dark ones) stay
  readable on it.
"""
import json
import os
import sys

from PIL import Image, ImageStat

HERE = os.path.dirname(os.path.abspath(__file__))
EXTENSION = os.path.dirname(HERE)
SOURCE = os.path.join(os.path.dirname(EXTENSION), 'chess-sets')
OUT = os.path.join(EXTENSION, 'look')
PIECE_SIZE = 256
QUALITY = 90

# In the order the settings page lists them. Scroll first: the user's pick.
SETS = [
    ('scroll', 'Scroll', 'suede'),
    ('scallop', 'Scallop', 'suede'),
    ('whisper', 'Whisper', 'suede'),
    ('damask', 'Damask', 'suede'),
    ('mono', 'Mono', 'suede'),
    ('court', 'Court', 'stone'),
    ('marble', 'Marble', 'stone'),
    ('crackle', 'Crackle', 'stone'),
    ('cathedral', 'Cathedral', 'stone'),
    ('imperial', 'Imperial', 'stone'),
    ('pearl', 'Pearl', 'stone'),
]
BOARDS = [
    ('marble', 'Blue marble'),
    ('slate', 'Slate'),
    ('crackle', 'Crackle'),
    ('imperial', 'Imperial'),
    ('pearl', 'Pearl'),
]
PIECES = ['wK', 'wQ', 'wR', 'wB', 'wN', 'wP', 'bK', 'bQ', 'bR', 'bB', 'bN', 'bP']


def hex_colour(rgb):
    return '#%02x%02x%02x' % tuple(round(c) for c in rgb)


def square_colours(board):
    """Average colour of the light and of the dark squares (a8 is light),
    away from the square edges."""
    size = board.size[0] // 8
    margin = size // 8
    sums = {0: [0.0, 0.0, 0.0], 1: [0.0, 0.0, 0.0]}
    for row in range(8):
        for col in range(8):
            box = (col * size + margin, row * size + margin, (col + 1) * size - margin, (row + 1) * size - margin)
            mean = ImageStat.Stat(board.crop(box)).mean
            for i in range(3):
                sums[(row + col) % 2][i] += mean[i] / 32
    return hex_colour(sums[0]), hex_colour(sums[1])


def main():
    if not os.path.isdir(SOURCE):
        sys.exit(f'No renders in {SOURCE}')
    catalog = {'sets': [], 'boards': [], 'defaults': {'pieces': SETS[0][0], 'board': BOARDS[0][0]}}
    total = 0
    for key, name, material in SETS:
        folder = os.path.join(OUT, 'pieces', key)
        os.makedirs(folder, exist_ok=True)
        for piece in PIECES:
            image = Image.open(os.path.join(SOURCE, 'pieces', key, f'{piece}.png')).convert('RGBA')
            # Premultiplied while scaling, so the edges keep no dark fringe.
            small = image.convert('RGBa').resize((PIECE_SIZE, PIECE_SIZE), Image.Resampling.LANCZOS).convert('RGBA')
            path = os.path.join(folder, f'{piece}.webp')
            small.save(path, 'WEBP', quality=QUALITY, alpha_quality=100, method=6)
            total += os.path.getsize(path)
        catalog['sets'].append({'id': key, 'name': name, 'material': material})
    os.makedirs(os.path.join(OUT, 'boards'), exist_ok=True)
    for key, name in BOARDS:
        board = Image.open(os.path.join(SOURCE, 'boards', f'{key}.jpg')).convert('RGB')
        path = os.path.join(OUT, 'boards', f'{key}.webp')
        board.save(path, 'WEBP', quality=QUALITY, method=6)
        total += os.path.getsize(path)
        light, dark = square_colours(board)
        catalog['boards'].append({'id': key, 'name': name, 'light': light, 'dark': dark})

    js = (
        '// Made by extension/scripts/make-look.py from chess-sets/: the piece sets and\n'
        '// boards in extension/look/. Read by src/look.js (on Lichess) and the settings\n'
        '// page. light/dark: the board\'s average square colours, for the coordinates.\n'
        f'globalThis.OX_LOOK = {json.dumps(catalog, indent=2)};\n'
    )
    with open(os.path.join(EXTENSION, 'src', 'look-catalog.js'), 'w') as out:
        out.write(js)
    print(f'{len(SETS)} sets, {len(BOARDS)} boards, {total / 1024:.0f} KB in extension/look/')


if __name__ == '__main__':
    main()
