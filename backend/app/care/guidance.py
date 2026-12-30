"""Stateless help turns. A service choice can never set a symptom or department."""
import re
from dataclasses import dataclass
from typing import Literal

from .communication import EXTRA_RISK, NEGATION, eligible, protect
from .terms import FILLERS, SYMPTOM, UNSAFE_CONTEXT, Match, match, normalized

Step = Literal["start", "need", "symptom"]
Need = Literal["clarify", "symptom", "companion", "conversation", "registration"]
Outcome = Need | Literal["emergency", "private", "blocked", "review"]


@dataclass(frozen=True)
class Plan:
    kind: Outcome
    # At most one of these paths can use the provider. No history or user ID.
    symptoms: Match | None = None
    need: Need | None = None


# Short answers are meaningful only after the four need choices are shown.
NEED_OPTIONS = (
    ("symptom", "一", "one", "first|1st"),
    ("companion", "二", "two", "second|2nd"),
    ("conversation", "三", "three", "third|3rd"),
    ("registration", "四", "four", "fourth|4th"),
)


def numbered_choice(value: str) -> Need | None:
    for index, (kind, chinese, word, ordinal) in enumerate(NEED_OPTIONS, 1):
        if re.fullmatch(
            rf"(?:(?:the )?(?:{ordinal})(?: one| option)?|(?:option |number |#)?(?:{index}|{word}))(?:,? please)?|"
            rf"(?:我?选(?:择)?)?第?[{index}{chinese}](?:个|项|种|个选项)?", value,
        ):
            return kind
    return None


SEE_DOCTOR = re.compile(
    r"(?:i (?:need|want) to )?see (?:a|the) doctor|(?:我?(?:想|要|需要))?(?:看病|看医生)"
)
ASK_START = re.compile(
    r"i(?:'m| am) not feeling (?:very )?well|i (?:don't|do not) know (?:what to do|where to start)|"
    r"我?(?:感觉|身体)?不太舒服(?:怎么办)?|我?不知道(?:该)?怎么办"
)


# Some ordinary, complete requests include terms that are intentionally
# blocked for symptom extraction. They can only open a local, non-clinical tool.
LOCAL_TOOLS = {
    "registration": re.compile(
        r"how (?:do|can) i register with (?:a|my) passport|i (?:don't|do not) have a chinese id(?: card)?|"
        r"i (?:don't|do not) have an appointment|i(?:'m| am) here for (?:my|the) first time|"
        r"it(?:'s| is) my first visit(?: in china)?|"
        r"我?(?:有|用|持有)?护照(?:如何|怎么)(?:建档|挂号)|我?没有中国身份证(?:怎么挂号)?|"
        r"我?还?没(?:有)?(?:挂号|预约)(?:,?(?:怎么|如何)(?:挂号|预约))?"
    ),
    "conversation": re.compile(
        r"i(?:'m| am) (?:already )?at (?:the )?hospital|我?(?:已经)?(?:到|在)医院(?:了)?"
    ),
    "companion": re.compile(
        r"(?:i need someone to |can someone )(?:(?:go|come) (?:with me to (?:the )?hospital|"
        r"to (?:the )?hospital with me)|accompany me to (?:the )?hospital)|"
        r"(?:我想找人|我需要有人|(?:有(?:没有)?人)?(?:能|可以))陪我去医院(?:看病|看医生)?吗?"
    ),
    "symptom": re.compile(
        r"我?不知道(?:应?该)?(?:挂|看)(?:什么|哪[个一]?)科(?:室)?|"
        r"i(?:'m| am) not sure which department(?: to ask for)?"
    ),
}

# A narrow service vocabulary limits what can leave the server on the
# non-clinical path. Check the entire request, not only the first matched cue.
CUES = {
    "companion": re.compile(
        r"\b(?:companions?|volunteers?|accompan(?:y|iment)|(?:come|go|stay|walk) with me|"
        r"come along|go along|join me)\b|陪诊|陪同|陪我|陪着我|志愿者|义工"
    ),
    "conversation": re.compile(
        r"\b(?:translat(?:e|ion|or)|interpreter|interpret|(?:talk|speak|communicate)(?: to| with)? (?:(?:a|the) )?"
        r"(?:staff|doctor|nurse|receptionist)|language help|english speaker)\b|翻译|口译|沟通|对话|交流"
    ),
    "registration": re.compile(
        r"\b(?:register|registration|first visit|first time|book(?:ing)?|appointments?|check[ -]?in)\b|"
        r"挂号|预约|报到|建档|第一次(?:来|在)?(?:中国|广州)?(?:看病|就诊)|初诊"
    ),
    "symptom": re.compile(r"\b(?:symptoms?|departments?)\b|症状|科室|挂(?:什么|哪[个一]?)科|看(?:什么|哪[个一]?)科"),
}
# Only these specific negations denote a non-clinical need.
LANGUAGE_GAP = re.compile(
    r"\b(?:can't|cannot|don't|do not) (?:speak|understand) (?:much )?(?:chinese|mandarin|english)\b|"
    r"(?:不会说?|不太会说?|听不懂)(?:中文|普通话|英文|英语)"
)
VAGUE = re.compile(r"\b(?:don't|do not) feel (?:very )?well\b|(?:身体|身上)?不舒服|有没有人")
SERVICE_WORDS = re.compile(
    r"\b(?:hi|hello|me|you|us|someone|somebody|anyone|anybody|person|who|how|here|there|"
    r"are|is|it|this|to|will|would|like|want|looking|find|help|support|assistance|"
    r"can|come|go|along|alone|by|myself|side|during|across|english|chinese|mandarin|speaking|"
    r"doctor|nurse|staff|at|clinic|china|guangzhou|make|describe|explain|check|feel|feeling|unwell|sick)\b|"
    r"你好|您好|可以|能|帮忙|帮助|帮|需要|想要?|请|你|您|人|医生|医护|护士|人员|工作人员|"
    r"哪里|去|就诊|怎么办|怎么|如何|看|一下|说|描述|用|英语|英文|中文|普通话|和|找|一起|广州|中国|个|志愿"
)


def plan_turn(text: str, step: Step) -> Plan:
    terms = match(text, "phrases")
    if terms.kind == "emergency":
        return Plan("emergency")
    value = normalized(text).replace("’", "'").rstrip(".!?。 ")
    if step == "need" and (choice := numbered_choice(value)):
        return Plan(choice)
    if step == "need" and SEE_DOCTOR.fullmatch(value):
        return Plan("symptom")
    if ASK_START.fullmatch(value):
        return Plan("clarify")
    for kind, pattern in LOCAL_TOOLS.items():
        if pattern.fullmatch(value):
            return Plan(kind)
    if terms.kind in {"private", "blocked"}:
        return Plan(terms.kind)
    if issue := protect(text):
        return Plan(issue)
    if re.search(r"\bwhat(?:'s| is) wrong with me\b|什么毛病|怎么治", value):
        return Plan("blocked")

    if len(terms.labels) > 1 or (terms.labels and EXTRA_RISK.search(value)):
        return Plan("review")
    if eligible(text, terms):
        return Plan("symptom" if terms.labels else "review", symptoms=terms)
    if SYMPTOM.search(value):
        return Plan("review")

    value = LANGUAGE_GAP.sub(" translate ", VAGUE.sub(" ", value))
    if UNSAFE_CONTEXT.search(value) or NEGATION.search(value):
        return Plan("review")
    hints = [kind for kind, pattern in CUES.items() if pattern.search(value)]
    if len(hints) > 1:
        return Plan("clarify")
    if hints:
        value = CUES[hints[0]].sub(" ", value)
    if len(text) > 160 or re.search(r"\d", text) or FILLERS.sub("", SERVICE_WORDS.sub(" ", value)):
        return Plan("review" if step == "symptom" or hints else "clarify")
    if hints:
        return Plan(hints[0], need=hints[0])
    # These short answers make sense when choosing an action. At the first
    # turn they require a matching model classification or further clarification.
    if re.search(r"\b(?:english|chinese|mandarin)\b|英文|中文|英语|普通话", value):
        return Plan("conversation" if step == "need" else "clarify", need="conversation")
    if re.search(r"\b(?:by my side|come along|alone)\b|一起", value):
        return Plan("companion" if step == "need" else "clarify", need="companion")
    return Plan("clarify")
