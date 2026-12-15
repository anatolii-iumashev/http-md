# http-md demo

Variables come from this block, `.env.http-md`, or `.env`.

```env
BASE_URL=https://httpbin.org
TOKEN=demo-token
```

## HTTPie

```httpie
http GET {{BASE_URL}}/get \
  Accept:application/json
```

## HTTPie with a JSON body

```http
http POST {{BASE_URL}}/post \
  name=Jason \
  year:=2001
```

## HTTPie inside a bash script

The `bash`, `sh`, `shell` and `zsh` blocks are read as shell scripts: every `http …` command runs,
and a body piped into it (`echo … | http …`) is sent as the request body.

```bash
echo '{
  "name": "Jason",
  "year": 2001
}' | \
  http POST {{BASE_URL}}/post \
  Content-Type:application/json
```

## REST Client

```rest
GET {{BASE_URL}}/headers
Authorization: Bearer {{TOKEN}}
Accept: application/json

###
POST {{BASE_URL}}/post
Content-Type: application/json

{"name": "Jason", "year": 2001}
```
