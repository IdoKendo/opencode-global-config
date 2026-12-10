"""Render a standalone review page from evidence.json and summary.json."""

import argparse
import json
import os
from pathlib import Path
import re
import sys
from tempfile import NamedTemporaryFile
from urllib.parse import urlsplit

from jinja2 import Environment, FileSystemLoader, StrictUndefined, TemplateError


def http_url(href, where="Evidence link"):
    if isinstance(href, str):
        url = urlsplit(href)
        if url.scheme in {"http", "https"} and url.hostname:
            return href
    raise ValueError(f"{where} must be an HTTP(S) URL.")


def has_text(value):
    return isinstance(value, str) and bool(value.strip())


def require_object(value, where, *text_fields):
    if not isinstance(value, dict):
        raise ValueError(f"{where} must be an object.")
    for field in text_fields:
        if not has_text(value.get(field)):
            raise ValueError(f"{where}.{field} must be nonempty text.")


def require_list(value, where, *, nonempty=False):
    if not isinstance(value, list) or (nonempty and not value):
        expected = "a nonempty list" if nonempty else "a list"
        raise ValueError(f"{where} must be {expected}.")
    return value


def check_tables(tables):
    for index, table in enumerate(require_list(tables, "summary.tables")):
        where = f"summary.tables[{index}]"
        require_object(table, where)
        headers = require_list(table.get("headers"), f"{where}.headers", nonempty=True)
        if not all(has_text(header) for header in headers):
            raise ValueError(f"{where}.headers must contain nonempty text.")
        for row_index, row in enumerate(require_list(table.get("rows"), f"{where}.rows")):
            if (not isinstance(row, list) or len(row) != len(headers)
                    or not all(isinstance(cell, str) for cell in row)):
                raise ValueError(f"{where}.rows[{row_index}] needs one text cell per header.")


def prepare_excerpts(values, where, section_number):
    excerpts = []
    for index, excerpt in enumerate(require_list(values, where)):
        location = f"{where}[{index}]"
        require_object(excerpt, location, "code", "source")
        anchor = f"excerpt-{section_number}-{index + 1}"
        url = excerpt.get("url")
        href = http_url(url, f"{location}.url") if url is not None else f"#{anchor}"
        excerpts.append(dict(excerpt, anchor=anchor, href=href))
    return excerpts


def prepare_flows(summary):
    flows = []
    number = 0
    if "flows" not in summary:
        return flows, number
    for flow_index, flow in enumerate(require_list(summary["flows"], "summary.flows", nonempty=True)):
        where = f"summary.flows[{flow_index}]"
        require_object(flow, where, "title")
        sections = []
        source_sections = require_list(flow.get("sections"), f"{where}.sections", nonempty=True)
        for index, section in enumerate(source_sections):
            location = f"{where}.sections[{index}]"
            require_object(section, location, "title", "body")
            if index == 0 and section["title"].strip().casefold() != "overview":
                raise ValueError(f"{location}.title must be Overview.")
            if "detail" in section and not isinstance(section["detail"], str):
                raise ValueError(f"{location}.detail must be text.")
            number += 1
            excerpts = prepare_excerpts(section.get("excerpts", []), f"{location}.excerpts", number)
            references = require_list(section.get("references", []), f"{location}.references")
            for ref_index, reference in enumerate(references):
                require_object(reference, f"{location}.references[{ref_index}]", "label", "url")
            sections.append(dict(section, number=number, excerpts=excerpts, references=references))
        flows.append(dict(flow, sections=sections))
    return flows, number


def check_evidence(evidence, walkthrough):
    require_object(evidence, "evidence.json", "title")
    local = evidence.get("provider") == "local"
    if local or walkthrough:
        require_object(evidence, "evidence.json", "base")
    if local:
        require_object(evidence, "evidence.json", "scope")
        if "url" not in evidence or evidence["url"] is not None or evidence.get("threads") != []:
            raise ValueError("Local evidence needs url: null and an empty threads list.")
    working_state = local and "head" in evidence and evidence["head"] is None
    if not working_state and not has_text(evidence.get("head")):
        raise ValueError("evidence.head must be a revision, or null for a local working state.")
    if not isinstance(evidence.get("diff"), str):
        raise ValueError("evidence.diff must be text.")
    if evidence.get("warning") is not None and not isinstance(evidence["warning"], str):
        raise ValueError("evidence.warning must be text or null.")
    fields = ("path", "status") if local else ("path",)
    for index, file in enumerate(require_list(evidence.get("files"), "evidence.files")):
        require_object(file, f"evidence.files[{index}]", *fields)
    for index, thread in enumerate(require_list(evidence.get("threads"), "evidence.threads")):
        require_object(thread, f"evidence.threads[{index}]", "path", "side")
        if not isinstance(thread.get("body"), str):
            raise ValueError(f"evidence.threads[{index}].body must be text.")


def render(evidence, summary):
    require_object(summary, "summary.json", "overview")
    for field in ("changes", "tests"):
        items = require_list(summary.get(field), f"summary.{field}", nonempty=True)
        if not all(has_text(item) for item in items):
            raise ValueError(f"summary.{field} must contain nonempty text.")
    check_tables(summary.get("tables", []))
    flows, section_count = prepare_flows(summary)
    check_evidence(evidence, bool(flows))
    env = Environment(loader=FileSystemLoader(Path(__file__).with_name("templates")),
                      autoescape=True, undefined=StrictUndefined, trim_blocks=True, lstrip_blocks=True,
                      keep_trailing_newline=True)
    env.filters["http_url"] = http_url
    return env.get_template("overview.html.jinja").render(
        evidence=evidence, summary=summary, flows=flows, section_count=section_count,
    )


def same_walkthrough(path, page):
    initial = '<a id="saved-position" href="#section-1">'
    if initial not in page or path.is_symlink() or not path.is_file():
        return False
    try:
        previous = path.read_text(encoding="utf-8")
    except (FileNotFoundError, UnicodeDecodeError):
        return False
    saved = re.search(r'<a id="saved-position" href="#(section-[1-9][0-9]*)">', previous)
    return (saved is not None and f'<section id="{saved[1]}">' in page
            and page.replace(initial, saved[0], 1) == previous)


def write_page(path, page):
    if same_walkthrough(path, page):
        return
    output = NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False)
    try:
        with output:
            output.write(page)
        os.replace(output.name, path)
    finally:
        Path(output.name).unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out", type=Path)
    out = parser.parse_args().out.resolve()
    page = render(*(json.loads((out / name).read_text(encoding="utf-8"))
                    for name in ("evidence.json", "summary.json")))
    path = out / "overview.html"
    write_page(path, page)
    print(path)


if __name__ == "__main__":
    os.umask(0o077)
    try:
        main()
    except (ValueError, KeyError, OSError, TemplateError) as error:
        sys.exit(str(error))
