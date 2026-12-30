"""Policies shared by the sentence-level endpoints. No dialogue or audio is stored."""
import re
from typing import Literal

from .terms import ALIASES, DANGER, FILLERS, SYMPTOM, TERMS, UNSAFE_CONTEXT, Match, normalized

Language = Literal["en", "zh-CN"]
IDENTIFIER = re.compile(
    r"\b(?:born|birth|dob)\b|\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}|出生|生日|我是[一-龥]{2,}|"
    r"\b(?:i am|i['’]m|this is) (?!feeling|having|coughing|here|waiting|looking|in |at |not |unable|sick|dizzy)[a-z]+\b|"
    r"@|https?://|www\.|(?:\d[\s.-]*){6}|\b[a-z]{1,4}\d{4,}|\b(?:my name is|i am called|i live at|"
    r"email|passport number|address|phone number|medical record|wechat id)\b|"
    r"我叫|姓名[是为:]|住址|地址|病历|手机号|护照号|身份证号|微信号|邮箱|"
    r"(?<![a-z])(?:[a-z][\s-]?){1,3}(?:\d[\s-]?){5,}"
)
UNSUPPORTED = re.compile(
    r"\b(?:directions?|routes?|navigate|map|closest|nearest|best (?:hospital|doctor|clinic)|recommend\w*|"
    r"what do i have|which (?:hospital|clinic)|how (?:do i|to|can i) get to|turn (?:left|right)|go straight|"
    r"diagnos\w*|treatments?|cure|can i wait|safe to wait|ignore|prompt|system|instructions?|prescribe\w*)\b|"
    r"诊断|回家观察|请吃|布洛芬|附属|[一二三四五六七八九十]院|溃疡|确诊|什么病|病因|治疗|能等吗|可以等|医院|诊所|推荐|排名|路线|导航|怎么去|怎么走|左转|右转|直走|"
    r"地图|最近的|哪家|忽略|指令|提示词|医院排名|用什么药|吃什么药|报告解读|严重吗|[<>{}]"
)
HIGH_RISK = re.compile(
    r"\b(?:take|ibuprofen|aspirin|hospital[s]?|[a-z]+itis|medications?|medicines?|drugs?|dos(?:e|age)s?|tablets?|pills?|"
    r"capsules?|antibiotics?|prescriptions?|allerg\w*|surgery|consent|mg|mcg|ml|insulin|penicillin|"
    r"you (?:have|should|need to|must|can wait)|take \d+|you are fine|no need|nothing serious|don't worry|"
    r"cancer|diabetes|infection|pneumonia|flu|disease|condition|benign|malignant)\b|"
    r"\d\s*(?:mg|ml|mcg)|药|过敏|手术|知情同意|处方|服用|剂量|毫克|毫升|每天|无须|不用|放心|没事|没问题|"
    r"不严重|必须|建议|考虑是|患有|你有|您有|得了|可能是|感染|炎症|肺炎|流感|癌|肿瘤|糖尿病"
)
EN = re.compile(r"[a-z]")
ZH = re.compile(r"[\u3400-\u9fff]")
DIGITS = re.compile(r"\d+(?:[.:/]\d+)*")
NEGATION = re.compile(r"\b(?:no|not|never|without|none|cannot|\w+n['’]t)\b|没|无|不|未")
# Only spellings of small, explicit intervals are interchangeable with digits.
# Keep the unit and the direction in the sentence for the qualifier checks.
EN_COUNTS = {word: str(i) for i, word in enumerate(
    "one two three four five six seven eight nine ten".split(), 1
)}
ZH_COUNTS = {word: str(i) for i, word in enumerate("一二三四五六七八九十", 1)} | {"两": "2"}
EN_INTERVAL = re.compile(
    r"\b(in|after) (" + "|".join(EN_COUNTS) + r")(?= (?:days?|weeks?|months?|hours?|minutes?)\b)"
)
ZH_INTERVAL = re.compile(
    r"(?<![\d零〇一二两三四五六七八九十百千万几])([一二两三四五六七八九十])(?=(?:天|周|星期|个月|小时|分钟)[之以]?后)"
)
# Both sides must describe the same supported concepts. These checks are
# intentionally conservative. An ambiguous translation is never shown.
CONCEPTS = (
    (r"(?:pick up|collect|get|retrieve) (?:(?:the|my|your) )?(?:reports?|results?)",
     r"(?:领取|拿到?|取)(?:我的|您的)?(?:报告|结果)"),
    (r"(?:verify|check|confirm) (?:(?:the|my|your) )?appointment time",
     r"(?:核对|确认|查看|查询)(?:一下)?(?:我的|您的)?预约的?时间"),
    (r"pay(?:ing|ment|ments)?|paid|bill(?:ing)?|charges?|fees?|costs?", "付款|支付(?!宝)|缴费|缴款|收费|费用|账单|结算"),
    (r"book(?:ed|ing)?|appointments?", "预约|挂号"), (r"register(?:ed|ing)?|registration", "建档|登记|注册"),
    (r"receipt[s]?|invoices?", "发票|票据|收据"), (r"insurance|insurer", "保险"),
    (r"results?|reports?", "报告|结果"), (r"interpreter|translate|translation", "翻译|口译"),
    (r"check[ -]?in|checked in", "报到|签到"), (r"number|queue|turn", "号码|叫号|轮到|排队"),
    (r"english", "英语|英文"), (r"mandarin|chinese", "普通话|汉语|中文"),
    (r"pain(?:ful)?|hurts?|aching|aches?", "疼|痛"), (r"symptoms?", "症状"),
)
QUALIFIERS = (
    ("hand", "手"), ("arm", "手臂|胳膊"), ("leg", "腿"), ("foot", "脚"),
    ("ear", "耳朵|耳"), ("tooth", "牙齿|牙"), ("back", "背"),
    ("cash", "现金"), ("card", "刷卡|卡"), ("wechat", "微信"), ("alipay", "支付宝"),
    ("printed|paper", "打印|纸质"),
    ("days?", r"(?<![今昨明后前])天"), ("weeks?", "周|星期"), ("months?", "个月"),
    ("hours?", "小时"), ("minutes?", "分钟"), ("left", "左"), ("right", "右"),
    ("time", "时间"), ("date", "日期"), ("now", "现在"),
    ("tomorrow", "明天"), ("today", "今天"), ("yesterday", "昨天"),
    (r"morning|(?<!i )a\.?m", "上午|早上"), (r"afternoon|p\.?m", "下午|晚上"),
    ("before", "之前|以前|(?<=[天点])前"),
    (r"after|in(?= \d+ (?:days?|weeks?|months?|hours?|minutes?))",
     r"之后|以后|(?<=[天点周])后|(?<=小时)后|(?<=分钟)后|(?<=个月)后|(?<=星期)后"),
)
# A translation must be one sentence. These are the only allowed words in a
# generated response, independent of what the provider was asked to do.
SAFE_EN = re.compile(
    r"\b(?:i|my|me|your|you|we|our|us|it|am|is|are|be|the|a|an|in|on|at|of|to|by|for|from|with|"
    r"this|that|there|here|these|those|where|how|when|what|which|much|can|could|would|do|does|did|"
    r"will|please|may|need|want|like|help|confirm|check|show|bring|get|collect|find|see|have|has|had|"
    r"been|start|started|since|long|available|ready|already|done|now|again|speak|speaking|understand|"
    r"cash|card|online|wechat|alipay|yuan|paper|copy|print|printed|staff|desk|time|date|next|visit|"
    r"ear|arm|tooth|leg|hand|side|back|feel|feeling|only|still|as|well|also)\b"
)
SAFE_ZH = re.compile(
    "请问|请|您|我|他|这|那|里|儿|在|吗|呢|是|可以|能|有|了|的|已经|还|要|到|用|给|为|"
    "帮|确认|核对|查看|查询|出示|拿|领取|打印|带|取|看|找|说|懂|理解|再|一次|需要|如何|怎么|"
    "什么|时候|多少|哪|边|侧|现在|完成|准备好|可用|出来|好|预约|现金|刷卡|卡|微信|支付宝|网上|"
    "时|点|分|元|份|纸质|工作人员|窗口|下次|就诊|开始|持续|多久|耳朵|牙齿|牙|耳|手臂|腿|手|背|感觉"
)
SYNTAX = re.compile(r"[0-9\s,，:：、。.?？!！'’/-]+")


def protect(text: str) -> Literal["private", "blocked", "emergency", "review"] | None:
    value = normalized(text)
    compact = re.sub(r"(?<=[一-龥])\s+(?=[一-龥])", "", value)
    if DANGER.search(compact):
        return "emergency"
    if IDENTIFIER.search(compact):
        return "private"
    if UNSUPPORTED.search(compact):
        return "blocked"
    if HIGH_RISK.search(compact):
        return "review"
    return None


# These colloquial forms are not interchangeable with the generic symptom label.
# Verify the whole pair, including the side, body site and onset.
SPECIFIC_COMPLAINTS = (
    (r"my (left|right) molar has been (?:aching|hurting) since last night\.?",
     r"我的?([左右])[边侧]?的?(?:磨牙|臼齿)从昨(?:天晚上|晚)(?:开始|起)?一直(?:疼痛?|痛)[.。]?"),
    (r"my (left|right) nostril is (?:blocked|clogged|stuffy|congested)\.?",
     r"我的?([左右])[边侧]?的?鼻孔(?:堵住|塞住|堵塞|堵)了?[.。]?"),
)


def valid_translation(original: str, translated: str, source: Language) -> bool:
    if not translated or protect(original) or protect(translated):
        return False
    en, zh = (normalized(original), normalized(translated)) if source == "en" else (
        normalized(translated), normalized(original)
    )
    if not EN.search(en) or ZH.search(en) or not ZH.search(zh):
        return False
    en = EN_INTERVAL.sub(lambda m: m[1] + " " + EN_COUNTS[m[2]], en)
    zh = ZH_INTERVAL.sub(lambda m: ZH_COUNTS[m[1]], zh)
    if DIGITS.findall(en) != DIGITS.findall(zh) or NEGATION.search(en) or NEGATION.search(zh):
        return False
    if en.endswith("?") != zh.endswith("?") or any(re.search(r"[!?。].|\.\s+\w", line) for line in (en, zh)):
        return False
    if re.search(r"\b(?:molar|nostril)s?\b", en) or re.search(r"磨牙|臼齿|鼻孔", zh):
        for english, chinese in SPECIFIC_COMPLAINTS:
            if (a := re.fullmatch(english, en)) and (b := re.fullmatch(chinese, zh)):
                return {"left": "左", "right": "右"}[a[1]] == b[1]
        return False
    en_words = [ALIASES[m.group()] for m in SYMPTOM.finditer(en)]
    zh_words = [ALIASES[m.group()] for m in SYMPTOM.finditer(zh)]
    if en_words != zh_words or len(en_words) > 1:
        return False
    supported = bool(en_words)
    en, zh = SYMPTOM.sub(" ", en), SYMPTOM.sub(" ", zh)
    for group in (CONCEPTS, reversed(QUALIFIERS)):
        for eng, chinese in group:
            en, n = re.subn(r"\b(?:" + eng + r")\b", " ", en)
            zh, m = re.subn(chinese, " ", zh)
            if n != m or n > 1:
                return False
            if group is CONCEPTS and n:
                supported = True
    # Check both sides so unrecognised words cannot simply vanish from the source.
    return supported and not SYNTAX.sub("", SAFE_ZH.sub("", zh)) and not SYNTAX.sub("", SAFE_EN.sub("", en))


# Single, short descriptions only. Explicitly reject unknown modifiers before
# using the model for a department. A clinical sentence is never synthesized.
EXTRA_RISK = re.compile(
    r"\b(?:and|or|plus|but|except|denied|isn.t|wasn.t|can.t|gone|resolved|blood|unusual|worse|"
    r"boy|girl|son|daughter|kid|infant|minor|mom|father|friend|wife|husband|elderly)\b|"
    r"以及|还有|伴随|而且|但是|或|和|消失|血|老人|幼儿|儿童|小朋友|孕|儿子|女儿|家人|妈妈|爸爸"
)
# Candidate evidence is separate from the symptom dictionary. A body site or a
# single keyword never makes a decision. Unknown qualifiers prevent transmission.
PAIN = r"\b(?:aching|hurting|aches?|hurts?|sore|painful|throbs?|throbbing|pain)\b|酸痛|作痛|疼痛|痛|疼"
EVIDENCE = {
    "toothache": (r"\b(?:tooth|teeth|molars?)\b|牙齿|牙|臼齿", PAIN),
    "sore_throat": (r"\bthroat\b|喉咙|嗓子", PAIN),
    "earache": (r"\bears?\b|耳朵", PAIN),
    "joint_pain": (r"\bjoints?\b|关节", PAIN),
    "blocked_nose": (r"\b(?:nose|nostrils?)\b|鼻子|鼻孔", r"\b(?:blocked|clogged|stuffy|stuffed|congested)\b|堵住|堵|塞住"),
    "runny_nose": (r"\bnose\b|鼻子", r"\b(?:running|dripping|runny)\b|流清水|流鼻水"),
    "itching": (r"\b(?:skin|arms?|hands?|legs?)\b|皮肤|手臂|胳膊", r"\b(?:itching|itches|itchy|itch)\b|发痒|痒"),
    "cough": (r"\bcough(?:ing)?\b|咳嗽|咳", r"\b(?:keep|kept|started|constantly|frequently)\b|总是|老是|反复"),
}
MODIFIERS = re.compile(
    r"\b(?:has|does|is|of|on|at|in|been|it|feels?|started|keeps?|left|right|upper|lower|back|"
    r"front|bottom|top|side|really|quite|bit|when|eat|eating|chew|chewing|night|evening|up)\b|"
    r"一颗|这颗|边|侧|上|下|左|右|后|面|前|吃东西时|咀嚼时|觉得|发|阵阵|晚上|感觉|总是|特别|老是"
)


def evidence_for(value: str, code: str) -> bool:
    if code not in EVIDENCE:
        return False
    site, descriptor = EVIDENCE[code]
    if not re.search(site, value) or not re.search(descriptor, value):
        return False
    if any(ALIASES[m.group()] != code for m in SYMPTOM.finditer(value)):
        return False
    remainder = re.sub(descriptor, " ", re.sub(site, " ", value))
    return not FILLERS.sub("", MODIFIERS.sub(" ", remainder))


def eligible(text: str, terms: Match) -> bool:
    value = normalized(text)
    if UNSAFE_CONTEXT.search(value) or protect(value):
        return False
    if terms.labels:
        return len(terms.labels) == 1
    if EXTRA_RISK.search(value) or len(value) > 120:
        return False
    return any(evidence_for(value, code) for code in EVIDENCE)


def verified_candidate(text: str, terms: Match, labels: list[str]) -> Match:
    """AI can suggest only a known label. Local rules exclusively own the map."""
    if len(labels) != 1 or labels[0] not in TERMS:
        return Match("uncertain")
    code = labels[0]
    if terms.labels:
        return terms if terms.labels == (code,) else Match("uncertain")
    if not evidence_for(normalized(text), code):
        return Match("uncertain")
    return Match("phrases", (code,))


def department_for(terms: Match) -> str | None:
    if len(terms.labels) == 1:
        return TERMS[terms.labels[0]][0]
    return None
