const fs = require('fs');
const path = require('path');
const Mocha = require('mocha');

function run() {
	// Create the mocha test
	const mocha = new Mocha({
		ui: 'tdd',
		color: true
	});

	fs.readdirSync(__dirname)
		.filter((file) => file.endsWith('.test.js'))
		.forEach((file) => mocha.addFile(path.join(__dirname, file)));

	return new Promise((resolve, reject) => {
		mocha.run((failures) => {
			if (failures > 0) {
				reject(new Error(`${failures} tests failed.`));
			} else {
				resolve();
			}
		});
	});
}

module.exports = {
	run
};
