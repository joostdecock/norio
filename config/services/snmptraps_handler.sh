#!/bin/bash

ZBX_SNMP_TRAP_DATE_FORMAT=${ZBX_SNMP_TRAP_DATE_FORMAT:-"+%Y-%m-%dT%T%z"}

date=$(date "$ZBX_SNMP_TRAP_DATE_FORMAT")

read host
read sender

# Parse sender address (backslashes needed to escape the brackets in the regex)
[[ ${sender} =~ \[(.*?)\].*\-\> ]] && sender_addr=${BASH_REMATCH[1]}

# Collect varbinds as key/value pairs
declare -a oids
declare -a vals

while read oid val; do
    if [[ "$oid" =~ snmpTrapAddress\.0 ]] || [[ "$oid" =~ 1\.3\.6\.1\.6\.3\.18\.1\.3\.0 ]]; then
        sender_addr=$val
    fi
    oids+=("$oid")
    vals+=("$val")
done

# Build varbinds JSON array
varbinds="["
for i in "${!oids[@]}"; do
    oid="${oids[$i]}"
    val="${vals[$i]}"
    oid="${oid//\\/\\\\}"
    oid="${oid//\"/\\\"}"
    val="${val//\\/\\\\}"
    val="${val//\"/\\\"}"
    varbinds="${varbinds}{\"oid\":\"${oid}\",\"value\":\"${val}\"}"
    [[ $i -lt $((${#oids[@]} - 1)) ]] && varbinds="${varbinds},"
done
varbinds="${varbinds}]"

# Escape host and sender for JSON
host="${host//\\/\\\\}"; host="${host//\"/\\\"}"
sender="${sender//\\/\\\\}"; sender="${sender//\"/\\\"}"
sender_addr="${sender_addr//\\/\\\\}"; sender_addr="${sender_addr//\"/\\\"}"

json="{\"timestamp\":\"${date}\",\"host\":\"${host}\",\"sender\":\"${sender}\",\"sender_addr\":\"${sender_addr}\",\"varbinds\":${varbinds}}"

echo "$json" >> "${ZABBIX_USER_HOME_DIR}/snmptraps/${sender_addr}.json"
