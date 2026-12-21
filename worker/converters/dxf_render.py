from __future__ import annotations

import sys
from pathlib import Path

import ezdxf
from ezdxf.addons.drawing import Frontend, RenderContext, layout, svg
from ezdxf.math import NULLVEC, Z_AXIS


def render_dxf_to_svg(
    dxf_path: Path, output_path: Path, *, libredwg_r11: bool = False
) -> Path:
    doc = ezdxf.readfile(str(dxf_path))
    if libredwg_r11:
        # Include block contents: nested INSERTs also need a valid OCS.
        for entity in doc.entitydb.values():
            if (
                entity.dxftype() in {"INSERT", "DIMENSION"}
                and entity.dxf.extrusion == NULLVEC
            ):
                entity.dxf.extrusion = Z_AXIS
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
    libredwg_r11 = len(argv) == 4 and argv[3] == "--libredwg-r11"
    if len(argv) != 3 and not libredwg_r11:
        print(
            "Usage: python -m worker.converters.dxf_render"
            " <input_dxf> <output_svg> [--libredwg-r11]",
            file=sys.stderr,
        )
        return 2

    render_dxf_to_svg(Path(argv[1]), Path(argv[2]), libredwg_r11=libredwg_r11)
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
