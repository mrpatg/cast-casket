# Mobile app contract (copied, don't edit here)

`api-contract.json` lists what the Android app needs from the API, and
`check.mjs` compares an OpenAPI spec with it. Both are copies from
[mrpatg/castcasket-mobile](https://github.com/mrpatg/castcasket-mobile)
(`contract/api-contract.json` and `tool/api-contract/check.mjs`), where the
app's own tests keep the contract in step with its code. That repo is
private, so the files are copied here instead of being used from there.

When the app changes what it needs, the mobile repo's CI turns red until this
copy is updated. Sync with, from the mobile repo:

    tool/api-contract/sync-website.sh ../cast-casket

`.github/workflows/mobile-contract.yml` runs the check on every PR:

    node scripts/dump-openapi.mjs > openapi.json
    node scripts/mobile-contract/check.mjs --spec openapi.json --contract scripts/mobile-contract/api-contract.json
