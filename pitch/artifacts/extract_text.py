#!/usr/bin/env python3
"""extract_text.py: the investor artifacts' exact wording, as markdown an agent can read.

The HTML snapshots in this directory are the documents of record (layout, diagrams, images). This
script writes ../text/<name>.md from each: the same words, nothing rewritten, laid out as markdown:
headings, paragraphs, lists, tables, the deck's slides with each diagram's accessible description, and
the Q&A's questions and answers. Styles, scripts and inline images are dropped.

    python3 pitch/artifacts/extract_text.py            # every *.html here -> ../text/*.md

Standard library only. Re-run it after replacing a snapshot with a newer version of its artifact.
"""
import html, os, re, sys
from html.parser import HTMLParser

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(HERE), "text")
VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"}
SKIP = {"style", "script", "head", "noscript", "template", "picture"}
BLOCK = {"p", "div", "section", "article", "header", "footer", "nav", "figure", "figcaption", "blockquote",
         "details", "summary", "main", "aside", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "table", "label"}


class Node:
    def __init__(self, tag, attrs, parent=None):
        self.tag, self.attrs, self.parent, self.children = tag, dict(attrs), parent, []

    def cls(self):
        return (self.attrs.get("class") or "").split()


class Tree(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = Node("root", {})
        self.cur = self.root

    def handle_starttag(self, tag, attrs):
        n = Node(tag, attrs, self.cur)
        self.cur.children.append(n)
        if tag not in VOID:
            self.cur = n

    def handle_startendtag(self, tag, attrs):
        self.cur.children.append(Node(tag, attrs, self.cur))

    def handle_endtag(self, tag):
        n = self.cur
        while n is not None and n.tag != tag:
            n = n.parent
        if n is not None and n.parent is not None:
            self.cur = n.parent

    def handle_data(self, data):
        self.cur.children.append(data)


def inline(n):
    """Text of a node with inline markup, whitespace collapsed."""
    if isinstance(n, str):
        return n
    if n.tag in SKIP or n.tag == "svg":
        return ""
    if n.tag == "br":
        return "\n"
    if n.tag == "img":
        return f"[image: {n.attrs.get('alt', '').strip()}]" if n.attrs.get("alt") else ""
    inner = "".join(inline(c) for c in n.children)
    t = re.sub(r"[ \t\r\f\v]*\n[ \t\r\f\v]*", "\n", re.sub(r"[ \t\r\f\v]+", " ", inner))
    if not t.strip():
        return t
    if "pill" in n.cls():  # a status chip: keep adjacent chips apart
        return f"[{t.strip()}] "
    if n.tag in ("b", "strong"):
        return f"**{t.strip()}**" + (" " if t.endswith(" ") else "")
    if n.tag in ("em", "i"):
        return f"*{t.strip()}*" + (" " if t.endswith(" ") else "")
    if n.tag == "code":
        return f"`{t.strip()}`"
    if n.tag == "a" and n.attrs.get("href", "").startswith("http"):
        return f"[{t.strip()}]({n.attrs['href']})"
    return t


def clean(s):
    return re.sub(r"\n{3,}", "\n\n", re.sub(r"[ \t]+\n", "\n", s)).strip()


def table(n):
    rows = []
    for tr in walk(n, "tr"):
        cells = [clean(inline(c)).replace("\n", " ").replace("|", "\\|") for c in tr.children
                 if not isinstance(c, str) and c.tag in ("td", "th")]
        if cells:
            rows.append(cells)
    if not rows:
        return ""
    w = max(len(r) for r in rows)
    rows = [r + [""] * (w - len(r)) for r in rows]
    out = ["| " + " | ".join(rows[0]) + " |", "|" + "---|" * w]
    out += ["| " + " | ".join(r) + " |" for r in rows[1:]]
    return "\n".join(out)


def walk(n, tag):
    for c in n.children:
        if isinstance(c, str):
            continue
        if c.tag == tag:
            yield c
        yield from walk(c, tag)


def has_block(n):
    return any(not isinstance(c, str) and (c.tag in BLOCK or c.tag == "svg" or has_block(c)) for c in n.children)


def render(n, out, depth=0, ol=None):
    """Append markdown blocks for node n to out (a list of strings)."""
    if isinstance(n, str):
        if n.strip():
            out.append(clean(n))
        return
    tag, cls = n.tag, n.cls()
    if tag in SKIP or "phone-only" in cls or "nav" in cls or "tools" in cls:
        return
    if tag == "svg":
        label = n.attrs.get("aria-label")
        if label:
            out.append(f"*Diagram:* {label.strip()}")
        return
    if tag == "title":
        return
    if tag == "section" and "slide" in cls:
        num = re.sub(r"\D", "", n.attrs.get("id", "")) or "?"
        eyebrow = next((clean(inline(c)) for c in walk(n, "div") if "eyebrow" in c.cls()), "")
        out.append(f"## Slide {num}" + (f" ({eyebrow})" if eyebrow else ""))
        sub = []
        for c in n.children:
            if not isinstance(c, str) and ("eyebrow" in c.cls() or "foot" in c.cls()):
                continue
            render(c, sub, depth)
        out.extend(x for x in sub if x != f"*{eyebrow}*")  # the eyebrow is already in the slide heading
        return
    if tag == "details" and "qa" in cls:
        summ = next((c for c in n.children if not isinstance(c, str) and c.tag == "summary"), None)
        qn = next((clean(inline(c)) for c in walk(summ, "span") if "qn" in c.cls()), "") if summ else ""
        q = next((clean(inline(c)) for c in walk(summ, "span") if "q" in c.cls()), "") if summ else ""
        out.append(f"### Q{qn}. {q}")
        for c in n.children:
            if not isinstance(c, str) and c.tag != "summary":
                render(c, out, depth)
        return
    if re.fullmatch(r"h[1-6]", tag):
        level = int(tag[1])
        out.append("#" * min(level + 1, 6) + " " + clean(inline(n)).replace("\n", " "))
        return
    if tag in ("ul", "ol"):
        k = 0
        for c in n.children:
            if isinstance(c, str) or c.tag != "li":
                continue
            k += 1
            sub = []
            if has_block(c):
                lead = "".join(inline(x) for x in c.children if isinstance(x, str) or x.tag not in BLOCK)
                if clean(lead):
                    sub.append(clean(lead))
                for x in c.children:
                    if not isinstance(x, str) and x.tag in BLOCK:
                        render(x, sub, depth + 1)
            else:
                sub.append(clean(inline(c)))
            text = "\n".join(s for s in sub if s)
            marker = f"{k}." if tag == "ol" else "-"
            pad = "  " * depth
            lines = text.split("\n")
            out.append(pad + f"{marker} " + lines[0] + "".join("\n" + pad + "   " + l for l in lines[1:]))
        return
    if tag == "table":
        t = table(n)
        if t:
            out.append(t)
        return
    if tag == "p" and "where" in cls:
        out.append(f"*{clean(inline(n))}*")
        return
    if tag in ("div", "section", "article", "header", "footer", "figure", "details", "summary", "main",
               "aside", "nav", "blockquote", "label", "body", "html", "root", "span", "a", "picture") and has_block(n):
        if "eyebrow" in cls:
            out.append(f"*{clean(inline(n))}*")
            return
        for c in n.children:
            render(c, out, depth)
        return
    text = clean(inline(n))
    if not text:
        return
    if "eyebrow" in cls:
        out.append(f"*{text}*")
    elif tag == "blockquote" or "quote" in cls:
        out.append("> " + text.replace("\n", "\n> "))
    elif tag == "figcaption" or "caption" in cls:
        out.append(f"*{text}*")
    else:
        out.append(text)


def convert(path):
    src = open(path, encoding="utf-8").read()
    t = Tree()
    t.feed(src)
    title = html.unescape(m.group(1)) if (m := re.search(r"<title>(.*?)</title>", src, re.S)) else os.path.basename(path)
    blocks = []
    render(t.root, blocks)
    body = "\n\n".join(b for b in blocks if b.strip())
    head = (f"# {title}\n\n*Text extraction of `pitch/artifacts/{os.path.basename(path)}`, the snapshot of record. "
            f"Same words, markdown layout; diagrams appear as their accessible descriptions. Regenerate with "
            f"`python3 pitch/artifacts/extract_text.py`.*\n\n")
    return head + body + "\n"


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    for name in sorted(os.listdir(HERE)):
        if name.endswith(".html"):
            md = convert(os.path.join(HERE, name))
            dst = os.path.join(OUT, name[:-5] + ".md")
            open(dst, "w", encoding="utf-8").write(md)
            print(f"{name} -> text/{os.path.basename(dst)} ({len(md.split())} words)")
