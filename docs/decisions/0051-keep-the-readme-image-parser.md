# 0051 Keep the README image parser

| Option | Dependency and CI cost | Fidelity to GitHub |
| --- | --- | --- |
| Keep the current parser | No added dependencies. #98 measured 130 ms on a 900 KB README and 0.8 s worst near 1 MB. | The fixtures cover the review findings. Remaining whitespace, footnote and HTML-block differences still cost maintenance. |
| [cmark-gfm] + [parse5] | Pin a native binary or build with CMake on Linux and macOS. Measure setup and parser startup. | Closest Markdown match at the pinned revision `7fe8904e`, including nested links, long fences and HTML-block boundaries. GitHub post-processes rendered HTML. |
| [micromark] + GFM + [parse5] | Node-only install with more packages. Measure cold install and parse time. | Handles ordinary GFM tables and code spans. [Footnote behavior differs]. Replay escaped pipes and VT/FF/NBSP cases. |

**Decision.** Keep the current parser. Revisit with cmark-gfm first when a plausible README gets the wrong result or runs slowly. Both replacements still need srcset candidate parsing and Git-index checks.

**Acceptance.** Replay [#98]'s 15 rounds, all regressions and the 288-case whitespace table. Match image targets and stay within the recorded runtime on the same inputs. Compare cold setup separately.

[cmark-gfm]: https://github.com/github/cmark-gfm
[parse5]: https://github.com/inikulin/parse5
[micromark]: https://github.com/micromark/micromark
[Footnote behavior differs]: https://github.com/micromark/micromark-extension-gfm-footnote#bugs
[#98]: https://github.com/FRIKKern/barkever/pull/98
