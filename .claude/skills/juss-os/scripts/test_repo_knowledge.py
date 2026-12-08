import unittest
from repo_knowledge import snapshot

class KnowledgeTests(unittest.TestCase):
    def test_only_public_owned_and_no_extra_fields(self):
        rows = [{'full_name':'jussray/a','visibility':'public','private':False,'default_branch':'main','archived':False,'secret':'never'}, {'full_name':'jussray/b','visibility':'private','private':True}, {'full_name':'other/c','visibility':'public','private':False}]
        result = snapshot(rows, '2026-12-08T07:49:00Z')
        self.assertEqual(result['repositories'], [{'repository':'jussray/a','default_branch':'main','archived':False,'head':'UNKNOWN','ci':'UNKNOWN','deployment':'UNKNOWN','runtime':'UNKNOWN'}])
        self.assertFalse(result['authorizationGranted'])
    def test_unknown_visibility_is_excluded(self):
        self.assertEqual(snapshot([{'full_name':'jussray/a'}], 'now')['count'], 0)
    def test_duplicate_and_sort(self):
        def row(name): return {'full_name':'jussray/'+name,'visibility':'public','private':False}
        result = snapshot([row('z'),row('a'),row('z')], 'now')
        self.assertEqual([r['repository'] for r in result['repositories']], ['jussray/a','jussray/z'])
    def test_missing_branch_not_invented(self):
        result = snapshot([{'full_name':'jussray/a','visibility':'public','private':False}], 'now')
        self.assertEqual(result['repositories'][0]['default_branch'], 'UNKNOWN')
