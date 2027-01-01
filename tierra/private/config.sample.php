<?php
// Copy to config.php in this folder and put the key in. config.php is never committed.
return [
    'key'          => 'PASTE-THE-GEMINI-API-KEY-HERE',
    'model'        => 'gemini-helium',
    'per_day'      => 40,   // new answers a day, everyone together; saved answers don't count
    'per_ip_hour'  => 8,    // new answers an hour for one visitor
];
