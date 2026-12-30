#!/usr/bin/env python3
import plistlib
import unittest
from pathlib import Path

import build


class BuildTests(unittest.TestCase):
    def test_unsigned_shortcut_round_trip(self):
        path = Path(build.FILENAME)
        self.assertTrue(path.exists())
        data = plistlib.loads(path.read_bytes())
        self.assertEqual(data["WFWorkflowName"], "Instagram Media Downloader 1.0.0")
        self.assertIn("ActionExtension", data["WFWorkflowTypes"])
        self.assertIn("WFURLContentItem", data["WFWorkflowInputContentItemClasses"])
        identifiers = [item["WFWorkflowActionIdentifier"] for item in data["WFWorkflowActions"]]
        self.assertIn("is.workflow.actions.downloadurl", identifiers)
        self.assertIn("is.workflow.actions.savetocameraroll", identifiers)
        self.assertGreaterEqual(identifiers.count("is.workflow.actions.downloadurl"), 3)


if __name__ == "__main__":
    unittest.main()
