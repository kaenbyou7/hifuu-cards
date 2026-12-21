"""Run with python3 -m unittest discover -s pipeline."""

import unittest

from member_identifiers import hash_member_uin, is_member_id


class MemberIdentifiersTest(unittest.TestCase):
    def setUp(self):
        self.key = bytes(range(32))

    def test_stable_for_same_member_only(self):
        expected = "m_8c4d602625191af331208ab23198373c"
        self.assertEqual(hash_member_uin(" 000742\n", self.key), expected)
        self.assertNotEqual(hash_member_uin("742", self.key), expected)
        self.assertNotEqual(hash_member_uin("000742", self.key[::-1]), expected)
        self.assertTrue(is_member_id(expected))

    def test_untrusted_strings_are_never_accepted_as_hashes(self):
        masked = hash_member_uin("合成成员", self.key)
        self.assertNotEqual(hash_member_uin(masked, self.key), masked)
        for value in (None, 1, "m_123456789abc", masked.upper(), masked + "\n"):
            self.assertFalse(is_member_id(value))
        for value in ("", " ", "\x00", "\ud800", "x\u202ey"):
            with self.assertRaises(ValueError):
                hash_member_uin(value, self.key)
        with self.assertRaises(TypeError):
            hash_member_uin(742, self.key)

    def test_missing_key_is_always_rejected(self):
        for key in (None, b"", b"x" * 31, "x" * 64):
            with self.assertRaises(ValueError):
                hash_member_uin("m_" + "f" * 32, key)
