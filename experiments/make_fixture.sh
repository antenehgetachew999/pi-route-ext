#!/usr/bin/env bash
# Build a small throwaway project whose files are big enough to push the prefix above provider minimum cacheable lengths.
# Usage: bash experiments/make_fixture.sh /tmp/exp-fixture
set -euo pipefail
DIR="${1:-/tmp/exp-fixture}"
rm -rf "$DIR"; mkdir -p "$DIR"; cd "$DIR"; git init -q
python3 - <<'PY'
import random
random.seed(7)
words = "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega".split()
for i in range(1, 9):
    with open(f"part{i}.txt", "w") as f:
        for ln in range(1, 260):
            f.write(f"{i}.{ln}: " + " ".join(random.choice(words) for _ in range(14)) + "\n")
PY
cat > prompt.txt <<'TXT'
Read part1.txt, then part2.txt, then part3.txt, and so on up to part8.txt. Use one read tool call per file, one file per step, in order.
After each file, say only "ok N" where N is the file number. After part8.txt, reply with the single word DONE.
TXT
echo "fixture ready in $DIR ($(cat part*.txt | wc -c) bytes of text)"
