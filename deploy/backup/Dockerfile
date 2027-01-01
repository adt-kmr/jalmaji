FROM postgres:16-alpine@sha256:f2f98726820d0342055351c6e9d36e705f5bfffb3dd53ff556325114b08afb6d
RUN apk upgrade --no-cache && rm -f /usr/local/bin/gosu && apk add --no-cache openssl rclone && mkdir /backups && chown postgres:postgres /backups
COPY backup.sh restore.sh entrypoint.sh /usr/local/bin/
RUN chmod 755 /usr/local/bin/*.sh
USER postgres
ENTRYPOINT []
CMD ["entrypoint.sh"]
