# Knightline chess engine

Knightline uses the unmodified Stockfish.js **19.0.2 lite single-threaded** engine.

- Stockfish.js: Copyright 2026 Chess.com, LLC, Nathan Rugg, and contributors.
- Stockfish: Copyright Tord Romstad, Marco Costalba, Joona Kiiski, Gary Linscott, and other contributors.
- Lite neural network: Chris Bao (sscg13), `nn-61e7af4bb97d`.
- License: GNU General Public License, version 3. See [COPYING.txt](./COPYING.txt).
- Exact corresponding source and build scripts: <https://github.com/nmrugg/stockfish.js/tree/v19.0.2>
- Source archive: <https://github.com/nmrugg/stockfish.js/archive/refs/tags/v19.0.2.tar.gz>
- Original, unmodified binary release: <https://github.com/nmrugg/stockfish.js/releases/tag/v19.0.2>
- Upstream Stockfish: <https://github.com/official-stockfish/Stockfish>

Stockfish runs in a local browser Worker. Chess positions are not sent to an engine server.
Knightline's move labels are custom estimates from short engine searches. They are not
official chess ratings, and can change with deeper analysis. The selected Elo is an
approximate training level. Below Stockfish's UCI Elo floor of 1320, Knightline uses
shallower analysis, imperfect candidate selection, and occasional legal oversights.
