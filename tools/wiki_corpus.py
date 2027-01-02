#!/usr/bin/env python3
"""Собирает русский текстовый корпус из Википедии для обучения языковой модели.

    python3 tools/wiki_corpus.py --target 3000000 --out corpus/ru-wiki.txt

Википедия отвечает 429 на частые запросы, поэтому: заголовки собираем по одной
теме с паузой, тексты тянем пачками по 20 страниц с backoff-повторами.
"""
import argparse
import json
import os
import random
import time
import urllib.error
import urllib.parse
import urllib.request

API = "https://ru.wikipedia.org/w/api.php"
UA = "GrapeScript-Agent/1.0 (corpus builder; contact: hub@grapescript.dev)"

TOPICS = [
    "нейронная сеть", "машинное обучение", "глубокое обучение", "языковая модель",
    "трансформер модель машинного обучения", "обратное распространение ошибки",
    "градиентный спуск", "перцептрон", "свёрточная нейронная сеть",
    "программирование", "язык программирования", "компилятор", "алгоритм",
    "структура данных", "база данных", "операционная система", "компьютерная сеть",
    "интерфейс программирования приложений", "свободное программное обеспечение",
    "Git", "JavaScript", "Python", "Java", "Android", "Всемирная паутина",
    "криптография", "хеш-функция", "искусственный интеллект", "робототехника",
    "квантовый компьютер", "микропроцессор", "архитектура компьютера",
    "теория информации", "статистика", "математика", "линейная алгебра",
    "дифференциальное уравнение", "физика", "квантовая механика", "астрономия",
    "Солнечная система", "биология", "ДНК", "эволюция", "экология", "климат",
    "история", "Древний Рим", "Средние века", "промышленная революция",
    "космонавтика", "искусство", "музыка", "архитектура", "литература",
    "философия", "логика", "экономика", "деньги", "языкознание", "психология",
    "медицина", "город", "транспорт", "энергетика", "интернет", "смартфон",
    "химия", "география", "педагогика", "право", "журналистика",
]


def api(params, tries=6):
    query = urllib.parse.urlencode({**params, "format": "json", "formatversion": "2"})
    delay = 2.0
    for attempt in range(tries):
        try:
            req = urllib.request.Request(API + "?" + query, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=45) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code in (429, 503):
                print(f"    {e.code}, пауза {delay:.0f} с", flush=True)
                time.sleep(delay)
                delay = min(delay * 2, 30)
                continue
            return {}
        except Exception:
            time.sleep(delay)
            delay = min(delay * 2, 30)
    return {}


def titles_for(term, limit=14):
    d = api({"action": "query", "list": "search", "srsearch": term, "srlimit": limit})
    return [x["title"] for x in d.get("query", {}).get("search", [])]


def extracts(batch):
    d = api({"action": "query", "prop": "extracts", "explaintext": 1, "exlimit": "max",
             "redirects": 1, "titles": "|".join(batch)})
    out = []
    for page in d.get("query", {}).get("pages", []):
        body = (page.get("extract") or "").strip().replace("\r", "")
        if len(body) >= 1200:
            out.append((page.get("title", ""), body))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--target", type=int, default=3_000_000)
    ap.add_argument("--out", default="corpus/ru-wiki.txt")
    args = ap.parse_args()

    titles, seen = [], set()
    random.shuffle(TOPICS)
    for term in TOPICS:
        for t in titles_for(term):
            if t not in seen:
                seen.add(t)
                titles.append(t)
        print(f"  заголовков: {len(titles)} (после «{term}»)", flush=True)
        if len(titles) >= 400:
            break
        time.sleep(1.2)

    parts, size = [], 0
    for i in range(0, len(titles), 20):
        batch = titles[i:i + 20]
        for title, body in extracts(batch):
            parts.append(f"\n\n## {title}\n\n{body}")
            size += len(body)
        print(f"  статей готово: {len(parts)} · {size / 1000:.0f} КБ", flush=True)
        if size >= args.target:
            break
        time.sleep(1.5)

    os.makedirs(os.path.dirname(args.out) or ".", exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        f.write("".join(parts))
    print(f"готово: {len(parts)} статей, {size} символов → {args.out}")


if __name__ == "__main__":
    main()
