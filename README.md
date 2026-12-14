# Fastest Top-10 Word Frequency Sprint in Node

Entry for the make.fun bounty
[Fastest Top-10 Word Frequency Sprint in Node](https://make.fun/c/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636):
read the one input file, count its lowercase words, and write the ten most
frequent as `word count` lines, count descending, ties in ascending
lexicographic (byte) order.

![bounty](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636.svg)
![rank](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636/ASEP9929/makefun-word-frequency-01/rank.svg)
![reward](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636/ASEP9929/makefun-word-frequency-01/reward.svg)

## How it works

`main.ts` makes one pass over the raw input buffer and never allocates a
string per word. Words are counted by length tier:

- 1–4 letters: a base-27 code indexes a direct count array.
- 5–6 letters: the letters packed 5 bits each are the key in an
  open-addressing hash table over typed arrays (integer key comparison).
- 7–12 letters: two such packs (first 6 letters, the rest) form the key.
- Longer words: the end is found 4 bytes at a time with a SWAR check,
  then counted in a hash table whose hash samples the first, middle and
  last letters plus the length; every hash match is confirmed by exact
  byte comparison, so collisions never merge different words.

Each distinct word also carries a lexicographic key (letters packed
5 bits each, left-aligned, zero-padded), so comparing those integers is
exactly byte-lexicographic order — including the prefix rule. Top-10
selection therefore decodes no strings until the final ten lines are
written.

Input and output directories come from `MAKEFUN_INPUT_DIR` /
`MAKEFUN_OUTPUT_DIR`, falling back to `/input` and `/output`; the output
name is the input name with `.in` replaced by `.out`.
