"""Comparison words the model may restate, tied to the server's own facts.

The model writes no numbers, but a sentence such as "기준보다 무릎을 덜 굽혔습니다" is far clearer than "표시된 차이를
확인해 보세요". So a direction word is allowed only when one of the sentence's evidence facts already carries that
direction (computed here from the server values, not from the model). An inverted or invented direction fails validation.
"""
import re

# canonical direction -> pattern in model text. Order matters only for readability; every match is collected.
PATTERNS = {
    'vs_ref': r'기준(?:\s*영상)?(?:보다|에\s*비해)',
    'vs_first': r'첫\s*반복(?:보다|에\s*비해)',
    'less_bend': r'덜\s*굽', 'more_bend': r'더\s*굽',
    'less_hinge': r'덜\s*접', 'more_hinge': r'더\s*접',
    'more_lean': r'더\s*숙', 'less_lean': r'덜\s*숙',
    'faster': r'더\s*빠르|더\s*빨랐|빨라', 'slower': r'더\s*느리|더\s*느렸|느려',
    'longer': r'더\s*길(?!이)|길었|길어', 'shorter': r'더\s*짧|짧았|짧아',
    'larger': r'더\s*크|더\s*컸|커졌|커지|더\s*넓', 'smaller': r'더\s*작|더\s*좁|작아',
    'higher': r'더\s*높|높아', 'lower': r'더\s*낮|낮아',
    'deeper': r'더\s*깊|깊어|더\s*앉', 'shallower': r'덜\s*앉|얕',
    'increase': r'증가|늘었|늘어', 'decrease': r'감소|줄었|줄어',
}
COMPILED = {k: re.compile(v) for k, v in PATTERNS.items()}
# The phrase shown to the model for each allowed direction.
PHRASES = {'vs_ref': '기준보다', 'vs_first': '첫 반복보다', 'less_bend': '덜 굽혔', 'more_bend': '더 굽혔',
           'less_hinge': '덜 접었', 'more_hinge': '더 접었', 'more_lean': '더 숙였', 'less_lean': '덜 숙였',
           'faster': '더 빨랐', 'slower': '더 느렸', 'longer': '더 길었', 'shorter': '더 짧았',
           'larger': '더 컸', 'smaller': '더 작았', 'higher': '더 높았', 'lower': '더 낮았',
           'deeper': '더 깊었', 'shallower': '덜 앉았', 'increase': '늘었', 'decrease': '줄었'}
# bigger value -> word, smaller value -> word
METRIC_WORDS = {'rom_cm': ('larger', 'smaller'), 'v': ('faster', 'slower'),
                'down': ('longer', 'shorter'), 'up': ('longer', 'shorter')}


def directions(text):
    """Canonical directions written in a text."""
    return {k for k, rx in COMPILED.items() if rx.search(text or '')}


def fact_directions(fact, facts):
    """Directions a fact establishes, from the server's values (findings: from the server's own sentence)."""
    fid, values = fact['id'], fact.get('values') or {}
    if fid in METRIC_WORDS and 'display_delta' in values:
        d = values['display_delta']
        return {'vs_ref'} | ({METRIC_WORDS[fid][0 if d > 0 else 1]} if d else set())
    if fid.startswith('endpoints_'):
        d, words = values.get('delta') or 0, METRIC_WORDS.get(values.get('metric'))
        if not d or not words:
            return {'vs_first'}
        return {'vs_first', words[0 if d > 0 else 1], 'increase' if d > 0 else 'decrease'}
    if fid == 'speed_change':
        return {'slower', 'decrease'}
    if fid.startswith('ref_'):
        return {'vs_ref'} | directions(fact.get('display_sentence', ''))
    if fact.get('members'):  # coverage / joint: the directions of the findings they group
        return set().union(*(fact_directions(facts[m], facts) for m in fact['members'] if m in facts))
    return set()
