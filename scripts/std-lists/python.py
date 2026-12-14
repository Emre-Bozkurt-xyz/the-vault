"""Prints Python's standard library as JSON, from the interpreter that runs it."""
import importlib
import inspect
import json
import platform
import sys
import warnings

warnings.simplefilter("ignore")

MODULES = """math cmath random statistics decimal fractions itertools functools operator collections collections.abc
heapq bisect array copy string re textwrap unicodedata datetime time calendar json csv io sys os os.path pathlib
typing dataclasses enum abc contextlib types inspect struct hashlib base64 secrets uuid pprint traceback
asyncio threading queue concurrent.futures subprocess tempfile shutil glob fnmatch graphlib zlib timeit unittest""".split()
TYPES = [str, list, dict, set, tuple, int, float, bytes]


def signature(value):
    try:
        text = str(inspect.signature(value))
    except (TypeError, ValueError):
        return None
    # What a reader needs: names and defaults, without annotations' results,
    # `self`, the `/` marker or sys.maxsize spelled out.
    text = text.split(" -> ")[0].replace(str(sys.maxsize), "…")
    text = text.replace(", /", "").replace("(/)", "()").replace("(self, ", "(").replace("(self)", "()").replace("(/, ", "(")
    return text if len(text) <= 60 else None


def entry(name, value):
    if inspect.ismodule(value):
        return ["m", name]
    if inspect.isclass(value):
        return ["c", name]
    if callable(value):
        detail = signature(value)
        return ["f", name, detail] if detail else ["f", name]
    return ["v", name]


members = {}
for name in MODULES:
    module = importlib.import_module(name)
    exported = set(getattr(module, "__all__", []))
    names = []
    for key in sorted(dir(module)):
        if key.startswith("_"):
            continue
        value = getattr(module, key)
        # What a module merely imported for itself is not its own.
        if exported and key not in exported and name not in ("os",):
            continue
        if not exported and inspect.ismodule(value):
            continue
        names.append(entry(key, value))
    members[name] = names

for kind in TYPES:
    members[f"<{kind.__name__}>"] = [entry(key, getattr(kind, key)) for key in sorted(dir(kind)) if not key.startswith("_")]

print(json.dumps({
    "source": f"CPython {platform.python_version()}",
    "globals": [["m", name] for name in sorted(sys.stdlib_module_names) if not name.startswith("_")],
    "members": members,
}))
