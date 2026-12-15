"""Cloudflare Web Analytics 비콘을 index.html에 넣는다(토큰은 일괄 배포 단계에서 발급).

사용: python3 apps/nbbang-calc/tools/insert_beacon.py <토큰>
"""
import re
import sys

PATH = '/workspace/apps/nbbang-calc/index.html'
MARK = '<!-- Cloudflare Web Analytics: 앱팩 일괄 배포 때 토큰을 넣어 이 자리에 비콘을 삽입합니다. -->'


def main():
    if len(sys.argv) != 2 or len(sys.argv[1]) < 20:
        print('usage: insert_beacon.py <32자리 토큰>')
        return 1
    token = sys.argv[1].strip()
    html = open(PATH, encoding='utf-8').read()
    beacon = ("<!-- Cloudflare Web Analytics --><script type='module' "
              "src='https://static.cloudflareinsights.com/beacon.min.js' "
              "data-cf-beacon='{\"token\": \"%s\"}'></script><!-- End Cloudflare Web Analytics -->" % token)
    if 'beacon.min.js' in html:
        html = re.sub(r"<!-- Cloudflare Web Analytics -->.*?<!-- End Cloudflare Web Analytics -->", beacon, html, flags=re.S)
        action = 'replaced'
    elif MARK in html:
        html = html.replace(MARK, beacon)
        action = 'inserted'
    else:
        html = html.replace('</body>', beacon + '\n</body>')
        action = 'appended'
    open(PATH, 'w', encoding='utf-8').write(html)
    print(action, token)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
