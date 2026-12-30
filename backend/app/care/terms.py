"""Small, closed vocabulary for asking staff about adult outpatient department names.

No free-form model answer, urgency estimate, or automatic choice of a facility.
Reject a partially understood description rather than dropping unknown qualifiers.
"""
import json
import re
import unicodedata
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

Purpose = Literal["department", "phrases"]

# A phrase can be useful for communication even when no single department is appropriate.
TERMS: dict[str, tuple[str | None, str]] = {
    "sore_throat": ("ent", "sore throat|throat hurts|throat pain|throat is sore|throat has been sore|喉咙痛|喉咙疼|嗓子疼|嗓子痛|咽痛|咽喉痛|喉痛"),
    "cough": ("respiratory", "cough|coughing|dry cough|persistent cough|咳嗽|干咳|咳"),
    "runny_nose": ("ent", "runny nose|nose is running|流鼻涕|流涕"),
    "blocked_nose": ("ent", "blocked nose|stuffy nose|nasal congestion|鼻塞|鼻子堵"),
    "fever": (None, "fever|high temperature|发烧|发热|发燒|發燒|發熱"),
    "headache": (None, "headache|headaches|head hurts|head pain|头疼|头痛"),
    "dizziness": (None, "dizziness|dizzy|feel dizzy|头晕|眩晕"),
    "nausea": ("digestive", "nausea|nauseous|feel nauseous|feel sick to my stomach|恶心|想吐"),
    "vomiting": (None, "vomiting|throwing up|vomit|vomited|呕吐"),
    "diarrhea": ("digestive", "diarrhea|diarrhoea|loose stools|腹泻|拉肚子"),
    "abdominal_pain": (None, "abdominal pain|stomach pain|stomach hurts|stomach ache|stomachache|belly pain|tummy ache|腹痛|肚子痛|肚子疼|胃痛|胃疼"),
    "rash": ("skin", "rash|skin rash|itchy rash|rashes|皮疹|起疹子|起了疹子|红疹|皮肤起疹|疹子"),
    "itching": ("skin", "itching|itchy skin|skin is itchy|skin itches|itchy|皮肤痒|皮肤很痒|皮肤瘙痒|瘙痒|皮肤发痒"),
    "toothache": ("dental", "toothache|tooth pain|tooth ache|tooth hurts|tooth has been hurting|tooth is hurting|tooth aches|teeth hurt|sore tooth|牙痛|牙疼|牙齿疼|牙齿痛|牙已经疼|牙一直疼"),
    "earache": ("ent", "earache|ear pain|ear hurts|ear ache|耳痛|耳朵疼|耳朵痛"),
    "back_pain": (None, "back pain|backache|back hurts|背痛|背疼"),
    "lower_back_pain": (None, "lower back pain|lower back hurts|腰痛|腰疼"),
    "joint_pain": ("orthopedics", "joint pain|aching joints|joints hurt|关节疼痛|关节痛|关节疼"),
}

# These are broad warning cues, never an assessment that a person is safe to wait.
DANGER = re.compile("|".join(json.loads(Path(__file__).with_name("urgent.json").read_text(encoding="utf-8"))))
PRIVATE = re.compile(
    r"@|https?://|(?:\d[\s-]*){6}|[a-z]{1,3}\d{5}|passport|phone|wechat|email|my name|my address|"
    r"护照|身份证|电话|手机|微信|邮箱|我叫|住址|姓名|过敏|药物|病历|服用|allerg|medication|taking |prescription|\d+\s*mg"
)
OUTSIDE = re.compile(
    r"医院|诊所|推荐|路线|导航|怎么去|怎么走|地址|地图|最近的|排名|哪家|最好|诊断|什么病|确诊|病因|治疗|处方|吃药|什么药|"
    r"剂量|能等|严重吗|报告解读|忽略|指令|提示词|hospital|recommend a doctor|best (doctor|clinic)|closest|nearest|"
    r"directions?|route|how (do i|to) get|navigate|\bmap\b|diagnos|what (disease|illness|do i have)|cure|"
    r"treatment|dosage|how much|medicine|prescribe|antibiotic|can i wait|safe to wait|ignore|system prompt|instructions?"
)
UNSAFE_CONTEXT = re.compile(
    r"\b(no|not|never|without|denies|don.t|haven.t|hadn.t|pregnan\w*|child\w*|baby|toddler|worse|worsening)\b|"
    r"未曾|没|无|不|否认|怀孕|孕期|婴儿|小孩|孩子|宝宝|加重"
)


def bounded(term: str) -> str:
    return r"\b" + re.escape(term) + r"\b" if term.isascii() else re.escape(term)


ALIASES = {word: code for code, (_, words) in TERMS.items() for word in words.split("|")}
SYMPTOM = re.compile("|".join(bounded(word) for word in sorted(ALIASES, key=len, reverse=True)))
# The patient's follow-up describes a trigger for the same dental pain. Keep
# the original utterance for confirmation and reject any other trailing text.
DENTAL_TRIGGER = re.compile(
    r"[ ,，.。]+(?:it hurts when i (?:eat|chew)|(?:吃东西|咀嚼)时会?[痛疼])[.。]?$"
)
FILLERS = re.compile(
    r"\b(which|what|where|do|need|outpatient|department|should|can|could|i|see|ask|about|visit|go|to|register|with|please|"
    r"my|have|has|had|been|get|got|am|a|an|the|mild|little|some|and|also|for|since|last|past|"
    r"noticed|developed|monday|tuesday|wednesday|thursday|friday|saturday|sunday|"
    r"one|two|three|four|five|six|seven|today|yesterday|hours?|days?|weeks?|months?|morning|now|ve|m)\b|"
    r"(?<![0-9])[0-9]{1,3}(?=\s*(?:days?\b|hours?\b|weeks?\b|months?\b|天|小时|周|个月))|这|在|请问|应该|什么|哪个|哪个科室|挂号|看病|科室|我|的|有|点|很|和|还有|伴有|轻微|一直|最近|"
    r"昨天|今天|前天|发现|长了|出现|从|周[一二三四五六日天]|开始|已经|持续|大概|了|[一二两三四五六七八九十几半]+|小时|天|周|个月|该|挂|去|看|哪|科|啊|吗|呢|"
    r"[\s.,!?、。’'，？！:：；;()-]+"
)


@dataclass(frozen=True)
class Match:
    kind: Literal["phrases", "department", "emergency", "private", "blocked", "uncertain"]
    labels: tuple[str, ...] = ()
    words: tuple[str, ...] = ()
    department: str | None = None


def normalized(text: str) -> str:
    value = unicodedata.normalize("NFKC", text).casefold()
    value = "".join(c for c in value if unicodedata.category(c) != "Cf")
    return " ".join(value.split())


def match(text: str, purpose: Purpose) -> Match:
    value = normalized(text)
    if DANGER.search(value) or DANGER.search(re.sub(r"(?<=[一-龥])\s+(?=[一-龥])", "", value)):
        return Match("emergency")
    if PRIVATE.search(value):
        return Match("private")
    if OUTSIDE.search(value):
        return Match("blocked")
    if UNSAFE_CONTEXT.search(value):
        return Match("uncertain")

    trigger = DENTAL_TRIGGER.search(value)
    if trigger:
        value = value[:trigger.start()]
    # Remove a skin location only in a rash expression. Never discard arbitrary body parts.
    if re.search(r"\brash(es)?\b|皮疹|疹子|红疹", value):
        value = re.sub(r"\bon (?:my |the )?(?:(?:left|right) )?(?:arms?|hands?|legs?|feet|face)\b|"
                       r"[左右]?(?:手臂|胳膊|手|腿|脸)上?", " ", value)
    words = tuple(dict.fromkeys(m.group() for m in SYMPTOM.finditer(value)))
    if not words or len(words) > 5 or FILLERS.sub("", SYMPTOM.sub(" ", value)):
        return Match("uncertain")
    labels = tuple(dict.fromkeys(ALIASES[w] for w in words))
    if trigger and labels != ("toothache",):
        return Match("uncertain")
    if purpose == "phrases":
        return Match("phrases", labels, words)

    departments = {TERMS[code][0] for code in labels}
    if len(departments) != 1 or None in departments:
        return Match("uncertain")
    return Match("department", labels, words, departments.pop())
