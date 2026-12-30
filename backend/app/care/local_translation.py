"""Translate complete, unambiguous patterns only. Do not drop qualifiers."""
import re

from .communication import Language
from .terms import normalized

SYMPTOMS = (
    ("a sore throat", "喉咙痛"), ("a cough", "咳嗽"), ("a runny nose", "流鼻涕"),
    ("a blocked nose", "鼻塞"), ("a fever", "发热"), ("a headache", "头痛"),
    ("dizziness", "头晕"), ("nausea", "恶心"), ("vomiting", "呕吐"),
    ("diarrhea", "腹泻"), ("abdominal pain", "腹痛"), ("a rash", "皮疹"),
    ("itching", "皮肤痒"), ("a toothache", "牙痛"), ("an earache", "耳痛"),
    ("back pain", "背痛"), ("lower back pain", "腰痛"), ("joint pain", "关节痛"),
)
UNITS = {"hour": "小时", "day": "天", "week": "周", "month": "个月"}
NUMBER = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7,
          "一": 1, "两": 2, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9, "十": 10}
LENGTH = r"([1-9][0-9]{0,2}|" + "|".join(NUMBER) + ")"
DURATION = {
    "en": re.compile(r"(.+?) for " + LENGTH + r" (hour|day|week|month)s?"),
    "zh-CN": re.compile(r"(.+?)(?:已经|持续)?了?" + LENGTH + r"(小时|天|周|个月)了?"),
}
ENGLISH = {form: pair for pair in SYMPTOMS for form in (pair[0], re.sub(r"^an? ", "", pair[0]))}
CHINESE = {pair[1]: pair for pair in SYMPTOMS}
ENGLISH.update({"my tooth hurts": CHINESE["牙痛"], "my tooth has been hurting": CHINESE["牙痛"],
                "coughing": CHINESE["咳嗽"], "my throat hurts": CHINESE["喉咙痛"]})
CHINESE.update({"牙疼": CHINESE["牙痛"], "喉咙疼": CHINESE["喉咙痛"], "发烧": CHINESE["发热"]})


# Keep body site and side attached to the symptom. Never drop unknown context.
AREAS = {"arm": "手臂", "hand": "手", "leg": "腿", "foot": "脚"}
SIDES = {"left": "左", "right": "右"}
TEETH = {"tooth": "牙", "back tooth": "后牙", "molar": "臼齿"}
SITES = {**TEETH, **AREAS, "ear": "耳朵"}
PHRASES = {}
for side_en, side_zh in SIDES.items():
    for location, zh_location in SITES.items():
        zh, en = f"{side_zh}{zh_location}", f"{side_en} {location}"
        PHRASES[f"my {en} hurts"] = f"我{zh}疼"
        PHRASES[f"my {en} has been hurting"] = f"我{zh}疼"
        if location in TEETH:
            PHRASES[f"my {en} hurts when i eat"] = f"我吃东西时{zh}疼"
        if location in AREAS:
            PHRASES[f"i have a rash on my {en}"] = f"我{zh}上有皮疹"
            PHRASES[f"i have had a rash on my {en}"] = f"我{zh}上有皮疹"
for location, zh_location in AREAS.items():
    PHRASES[f"i have a rash on my {location}"] = f"我{zh_location}上有皮疹"

EN_SITES = {}
for en, zh in PHRASES.items():
    # For bare descriptions use the first, present-tense variant.
    EN_SITES.setdefault(zh, en.capitalize().replace(" i ", " I "))


def local_line(text: str, source: Language) -> str | None:
    phrase = normalized(text).rstrip("。.").strip().replace("’", "'")
    duration = DURATION[source].fullmatch(phrase)
    if duration:
        phrase, amount, unit = duration.groups()
        count = NUMBER.get(amount, amount)
        if source == "zh-CN":
            english_unit = next(key for key, value in UNITS.items() if value == unit)
            plural = "" if str(count) == "1" else "s"
    if source == "en":
        if zh := PHRASES.get(phrase.replace("i've ", "i have ")):
            return zh + (f"已经{count}{UNITS[unit]}了。" if duration else "。")
        symptom = re.sub(r"^(?:i have had |i've had |i have |i've been |i have been )", "", phrase)
        if match := ENGLISH.get(symptom):
            return ("我有皮疹" if match[1] == "皮疹" else f"我{match[1]}") + (f"已经{count}{UNITS[unit]}了。" if duration else "。")
    else:
        if en := EN_SITES.get(phrase):
            if not duration:
                return en + "."
            ongoing = en.replace(" hurts", " has been hurting").replace("I have ", "I have had ")
            return f"{ongoing} for {count} {english_unit}{plural}."
        if match := CHINESE.get(re.sub("^我有?", "", phrase)):
            if not duration:
                return f"I have {match[0]}."
            return f"I have had {match[0]} for {count} {english_unit}{plural}."
    return None
