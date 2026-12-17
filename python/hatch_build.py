"""Refuses to build a wheel without the widget bundle, which `npm run build:widget` makes."""

from pathlib import Path

from hatchling.builders.hooks.plugin.interface import BuildHookInterface


class CustomBuildHook(BuildHookInterface):
    def initialize(self, version, build_data):
        static = Path(self.root) / "src" / "zmap_viewer" / "static"
        missing = [n for n in ("widget.js", "widget.css", "viewer-document.schema.json") if not (static / n).is_file()]
        if missing:
            raise RuntimeError(f"{static}: missing {', '.join(missing)}; run `npm run build:widget` first")
