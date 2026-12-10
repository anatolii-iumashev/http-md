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
