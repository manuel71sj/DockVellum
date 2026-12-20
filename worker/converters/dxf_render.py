from __future__ import annotations

import sys
from pathlib import Path

import ezdxf
from ezdxf.addons.drawing import Frontend, RenderContext, layout, svg


def render_dxf_to_svg(dxf_path: Path, output_path: Path) -> Path:
    doc = ezdxf.readfile(str(dxf_path))
    msp = doc.modelspace()
    ctx = RenderContext(doc)
    backend = svg.SVGBackend()
    Frontend(ctx, backend).draw_layout(msp)
    page = layout.Page(0, 0, layout.Units.mm, margins=layout.Margins.all(2))
    svg_content = backend.get_string(page)

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(svg_content, encoding="utf-8")

    if not output_path.is_file() or output_path.stat().st_size == 0:
        raise RuntimeError("ezdxf produced an empty SVG output.")

    return output_path


def main(argv: list[str]) -> int:
    if len(argv) != 3:
        print(
            "Usage: python -m worker.converters.dxf_render <input_dxf> <output_svg>",
            file=sys.stderr,
        )
        return 2

    render_dxf_to_svg(Path(argv[1]), Path(argv[2]))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
