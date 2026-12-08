"""Read-only public GitHub inventory; never infer runtime or authorization."""
import datetime
import json
import urllib.request

OWNER = 'jussray'
SOURCE = f'https://api.github.com/users/{OWNER}/repos'


def snapshot(rows, observed_at):
    by_name = {}
    for row in rows:
        name = row.get('full_name', '')
        if not isinstance(name, str) or not name.startswith(OWNER + '/'):
            continue
        if row.get('visibility') != 'public' or row.get('private') is not False:
            continue
        by_name[name.lower()] = {'repository': name,
            'default_branch': row.get('default_branch') or 'UNKNOWN',
            'archived': row.get('archived', 'UNKNOWN'), 'head': 'UNKNOWN',
            'ci': 'UNKNOWN', 'deployment': 'UNKNOWN', 'runtime': 'UNKNOWN'}
    return {'source': SOURCE, 'observedAt': observed_at, 'scope': 'public metadata only',
            'authorizationGranted': False, 'count': len(by_name),
            'repositories': [by_name[key] for key in sorted(by_name)]}


def main():
    rows = []
    page = 1
    while True:
        request = urllib.request.Request(f'{SOURCE}?type=owner&per_page=100&page={page}',
            headers={'Accept': 'application/vnd.github+json', 'User-Agent': 'ULTRATHINK-repo-knowledge'})
        with urllib.request.urlopen(request, timeout=20) as response:
            batch = json.load(response)
        if not isinstance(batch, list):
            raise ValueError('Expected GitHub repository list')
        rows.extend(batch)
        if len(batch) < 100:
            break
        page += 1
    print(json.dumps(snapshot(rows, datetime.datetime.now(datetime.timezone.utc).isoformat()), indent=2))


if __name__ == '__main__':
    main()
