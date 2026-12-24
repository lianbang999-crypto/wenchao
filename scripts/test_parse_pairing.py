import re
import unittest
from numbered_parallel import parse_numbered_parallel, section_number
from migrate_v2 import convert_segments
from parse_v2 import known_layout, pair_by_text


class NumberedParallelTests(unittest.TestCase):
    def test_notes_end_at_next_section_without_relying_on_bold(self):
        lines = ['（一）', '原文甲', '白话甲', '', '【注释】', '[1]【词】释义', '',
                 '（二）', '原文乙', '白话乙', '', '【注释】', '[1]【另词】另一义']
        parsed = parse_numbered_parallel(lines, 2)
        convert_segments.dropped = 0
        out = convert_segments(parsed, [], 'fixture')
        self.assertEqual([x for s in out for x in s['orig']], ['（一）', '原文甲', '（二）', '原文乙'])
        self.assertEqual([x for s in out for x in s['trans']], ['白话甲', '白话乙'])
        self.assertEqual([n['text'] for s in out for n in s['notes']], ['释义', '另一义'])

    def test_missing_section_and_ambiguous_pair_fail_closed(self):
        with self.assertRaises(ValueError):
            parse_numbered_parallel(['（一）', '原', '译', '', '（三）', '原', '译'], 3)
        with self.assertRaises(ValueError):
            parse_numbered_parallel(['（一）', '原', '译', '不明行'], 1)

    def test_source_number_variants(self):
        self.assertEqual([section_number(x) for x in ['（十）', '（四一）', '（六十七）']], [10, 41, 67])


class PairingTests(unittest.TestCase):
    """白话误入原文栏的几种底本排法（三编补）。"""
    O1, T1 = '虽则如是，因斋庆赞一句。观音无刹不现身，活佛原是慈悲心。', '虽然如此，因斋庆赞一句。观音无刹不现身，活佛原是慈悲心啊。'
    O2, T2 = '焚化公据，纸灰不散。僧立莲华，纹理彻现。', '焚化《西方公据》，纸灰不散。僧人立在莲华中，图像纹理完全显现。'

    def test_near_identical_vernacular_is_paired(self):
        self.assertEqual(pair_by_text([self.O1, self.T1]), [(self.O1, self.T1)])

    def test_alternating_and_halved_layouts(self):
        want = [(self.O1, self.T1), (self.O2, self.T2)]
        self.assertEqual(pair_by_text([self.O1, self.T1, self.O2, self.T2]), want)
        self.assertEqual(pair_by_text([self.O1, self.O2, self.T1, self.T2]), want)

    def test_unrelated_paragraphs_are_left_alone(self):
        self.assertIsNone(pair_by_text([self.O1, self.O2]))
        self.assertIsNone(pair_by_text([self.O1, self.T1, self.O2]))

    def test_known_layout_keeps_heading_apart(self):
        got = known_layout('赠太虚法师诗二首', ['其一'] + list('甲乙丙丁戊己庚辛'))
        self.assertEqual(got, [{'o': '其一'}, {'os': list('甲乙丙丁'), 'ts': list('戊己庚辛')}])


if __name__ == '__main__':
    unittest.main()
