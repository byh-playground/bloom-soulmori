using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
    services = [
        (name = "main", worker = (
            compatibilityDate = "2026-10-19",
            modules = [(name = "worker.js", esModule = embed "worker.js")],
            bindings = [
                (name = "SOULMORI_ROOM", durableObjectNamespace = (className = "SoulmoriRoom")),
                (name = "SOULMORI_ENABLED", text = "1"),
                (name = "SOULMORI_HOST_RECOVERY", text = "1"),
                (name = "BLOOM_RELAY_COMMIT", text = "1212121212121212121212121212121212121212")
            ],
            durableObjectNamespaces = [
                (className = "SoulmoriRoom", uniqueKey = "soulmori-loopback-qa", enableSql = true)
            ],
            durableObjectStorage = (localDisk = "disk")
        )),
        (name = "disk", disk = (path = "db", writable = true))
    ],
    sockets = [(name = "http", address = "127.0.0.1:18801", http = (), service = "main")]
);
