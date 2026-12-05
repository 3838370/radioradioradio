# build.py: the site as it goes online, in site/ (only the standard library).
#   python build.py            -> site/ : what a browser loads, and nothing else
#   python build.py --tests    -> the same plus test.html and tests/ (to check the build)
# What changes from the working folder:
#   - JavaScript without comments, indentation or blank lines (the code itself untouched:
#     strings, template literals and regular expressions are kept as they are);
#   - styles.css without comments and indentation;
#   - instrumentos/bundle.json with each sound's recipe as compact JSON;
#   - only what the page loads: no tests, renders, scripts, single .rad/.inst files (the
#     bundles hold them), no serve.py.
# Upload the contents of site/ to any static host (GitHub Pages, Netlify, Vercel...).
import json, os, re, shutil, sys

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(ROOT, 'site')
KEYWORDS_BEFORE_REGEX = {'return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'yield', 'await', 'instanceof'}


def strip_js(src):
    """Removes comments, indentation, trailing spaces and blank lines. Newlines stay (so
    automatic semicolons are where they were)."""
    out = []
    i, n = 0, len(src)
    last = ''        # the last significant character emitted in code
    word = ''        # the last identifier emitted in code (for "return /re/")
    stack = []       # brace depth inside each open template literal's ${ }

    def emit(s):
        out.append(s)

    def at_line_start():
        return not out or out[-1].endswith('\n')

    while i < n:
        c = src[i]
        # inside a template literal's ${ }: a } closes it when the depth is back to 0
        if stack and c == '}' and stack[-1] == 0:
            stack.pop()
            emit(c)
            i += 1
            i = template(src, i, out, stack)
            last, word = '`', ''
            continue
        if c == '{' and stack:
            stack[-1] += 1
        elif c == '}' and stack:
            stack[-1] -= 1
        if c in ' \t':
            if at_line_start():
                i += 1
                continue
            j = i
            while j < n and src[j] in ' \t':
                j += 1
            if j < n and src[j] in '\r\n':
                i = j
                continue
            emit(' ')
            i = j
            continue
        if c in '\r\n':
            if not at_line_start():
                emit('\n')
            i += 1
            continue
        if c == '/' and i + 1 < n and src[i + 1] == '/':
            while i < n and src[i] not in '\r\n':
                i += 1
            continue
        if c == '/' and i + 1 < n and src[i + 1] == '*':
            j = src.find('*/', i + 2)
            j = n if j < 0 else j + 2
            if not at_line_start() and out and not out[-1].endswith(' '):
                emit(' ')
            i = j
            continue
        if c in '\'"':
            j = i + 1
            while j < n and src[j] != c:
                j += 2 if src[j] == '\\' else 1
            emit(src[i:j + 1])
            i = j + 1
            last, word = c, ''
            continue
        if c == '`':
            emit(c)
            i = template(src, i + 1, out, stack)
            last, word = '`', ''
            continue
        if c == '/':
            regex = last == '' or last in '(,=:[!&|?{};+-*%<>~^' or word in KEYWORDS_BEFORE_REGEX
            if regex:
                j = i + 1
                cls = False
                while j < n:
                    ch = src[j]
                    if ch == '\\':
                        j += 2
                        continue
                    if ch == '[':
                        cls = True
                    elif ch == ']':
                        cls = False
                    elif ch == '/' and not cls:
                        break
                    elif ch in '\r\n':
                        raise ValueError('regex across a line at %d: %r' % (i, src[i:i + 40]))
                    j += 1
                j += 1
                while j < n and (src[j].isalnum()):
                    j += 1
                emit(src[i:j])
                i = j
                last, word = '/', ''
                continue
        m = re.compile(r'[A-Za-z_$][\w$]*').match(src, i)
        if m:
            emit(m.group(0))
            word = m.group(0)
            last = 'a'
            i = m.end()
            continue
        emit(c)
        last, word = c, ''
        i += 1
    return ''.join(out).strip() + '\n'


def template(src, i, out, stack):
    """Copies a template literal from just after its opening ` up to and including its
    closing ` (or up to an opening ${, pushing a new brace depth). Returns the new index."""
    n = len(src)
    j = i
    while j < n:
        ch = src[j]
        if ch == '\\':
            j += 2
            continue
        if ch == '`':
            out.append(src[i:j + 1])
            return j + 1
        if ch == '$' and j + 1 < n and src[j + 1] == '{':
            out.append(src[i:j + 2])
            stack.append(0)
            return j + 2
        j += 1
    out.append(src[i:])
    return n


def strip_css(src):
    src = re.sub(r'/\*.*?\*/', '', src, flags=re.S)
    lines = [l.strip() for l in src.split('\n')]
    return '\n'.join(l for l in lines if l) + '\n'


def compact_inst(text):
    lines = text.replace('\r\n', '\n').split('\n')
    head = []
    k = 0
    while k < len(lines) and lines[k].startswith('//'):
        head.append(lines[k])
        k += 1
    body = json.loads('\n'.join(lines[k:]))
    return '\n'.join(head + [json.dumps(body, ensure_ascii=False, separators=(',', ':'))]) + '\n'


def copy_tree_js(rel):
    for dirpath, _, names in os.walk(os.path.join(ROOT, rel)):
        for name in names:
            src = os.path.join(dirpath, name)
            dst = os.path.join(OUT, os.path.relpath(src, ROOT))
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            if name.endswith('.js'):
                with open(src, encoding='utf-8') as f:
                    text = f.read()
                with open(dst, 'w', encoding='utf-8', newline='\n') as f:
                    f.write(strip_js(text))
            else:
                shutil.copy2(src, dst)


def main():
    tests = '--tests' in sys.argv
    # first the bundles and index.html from the files as they are now (a sound saved with
    # the site's GUARDAR button, a pattern edited by hand: all of it goes along)
    sys.path.insert(0, ROOT)
    import serve
    serve.write_index()
    serve.write_bundles()
    serve.write_preload()
    if os.path.isdir(OUT):
        shutil.rmtree(OUT)
    os.makedirs(OUT)
    copy_tree_js('src')
    copy_tree_js('lib')
    if not tests:
        os.remove(os.path.join(OUT, 'src', 'all.js'))  # only the tests use it
    shutil.copytree(os.path.join(ROOT, 'icons'), os.path.join(OUT, 'icons'))
    for name in ['index.html', 'manifest.json']:
        shutil.copy2(os.path.join(ROOT, name), os.path.join(OUT, name))
    with open(os.path.join(ROOT, 'styles.css'), encoding='utf-8') as f:
        css = strip_css(f.read())
    with open(os.path.join(OUT, 'styles.css'), 'w', encoding='utf-8', newline='\n') as f:
        f.write(css)
    # the bundles (and their indexes, for the bundle's file list)
    for folder in ['patterns', 'instrumentos']:
        os.makedirs(os.path.join(OUT, folder))
        shutil.copy2(os.path.join(ROOT, folder, 'index.txt'), os.path.join(OUT, folder, 'index.txt'))
        with open(os.path.join(ROOT, folder, 'bundle.json'), encoding='utf-8') as f:
            bundle = json.load(f)
        if folder == 'instrumentos':
            bundle = [{'file': x['file'], 'text': compact_inst(x['text'])} for x in bundle]
        with open(os.path.join(OUT, folder, 'bundle.json'), 'w', encoding='utf-8', newline='\n') as f:
            json.dump(bundle, f, ensure_ascii=False, separators=(',', ':'))
    if tests:
        shutil.copy2(os.path.join(ROOT, 'test.html'), os.path.join(OUT, 'test.html'))
        copy_tree_js('tests')
        # the tests compare the bundles with the single files: those go along
        for folder in ['patterns', 'instrumentos']:
            for dirpath, _, names in os.walk(os.path.join(ROOT, folder)):
                for name in names:
                    if name.endswith(('.rad', '.inst')):
                        src = os.path.join(dirpath, name)
                        dst = os.path.join(OUT, os.path.relpath(src, ROOT))
                        os.makedirs(os.path.dirname(dst), exist_ok=True)
                        if name.endswith('.inst'):
                            with open(src, encoding='utf-8') as f:
                                text = compact_inst(f.read())
                            with open(dst, 'w', encoding='utf-8', newline='\n') as f:
                                f.write(text)
                        else:
                            shutil.copy2(src, dst)
    open(os.path.join(OUT, '.nojekyll'), 'w').close()  # GitHub Pages: serve every file as it is
    total = 0
    for dirpath, _, names in os.walk(OUT):
        for name in names:
            total += os.path.getsize(os.path.join(dirpath, name))
    print(f'site/: {total / 1024:.0f} KB' + (' (com os testes)' if tests else ''))


if __name__ == '__main__':
    main()
